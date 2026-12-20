// functions/api/webcams.js
export async function onRequestGet(context) {
  const { request, env } = context;

  if (!env.WINDY_API_KEY) {
    return jsonResponse(
      { error: "Falta configurar la variable de entorno WINDY_API_KEY en Cloudflare Pages." },
      500
    );
  }

  const url = new URL(request.url);
  const bboxParam = url.searchParams.get("bbox"); // north,east,south,west
  const categories = url.searchParams.get("categories") || "";
  const requestedGrid = parseInt(url.searchParams.get("grid") || "3", 10);
  const grid = Number.isFinite(requestedGrid) ? Math.max(1, Math.min(3, requestedGrid)) : 3;

  if (!bboxParam || !/^-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(bboxParam)) {
    return jsonResponse({ error: "Parámetro bbox inválido. Usa: north,east,south,west" }, 400);
  }

  const [north, east, south, west] = bboxParam.split(",").map(Number);
  if (![north, east, south, west].every(Number.isFinite) || north <= south || east <= west) {
    return jsonResponse({ error: "Coordenadas bbox fuera de rango." }, 400);
  }

  // Caché en Cloudflare Edge (5 minutos para no superar el TTL de tokens de Windy Free)
  const cache = caches.default;
  const cacheKey = new Request(url.toString(), { method: "GET" });
  const cachedResponse = await cache.match(cacheKey);
  if (cachedResponse) {
    return cachedResponse;
  }

  const allowedCategories = ["traffic", "meteo", "city", "coast", "airport", "beach", "mountain"];
  const validCategory = allowedCategories.includes(categories) ? categories : "";

  // Subdividir el bbox en grid x grid subzonas para superar el límite de 50 por petición
  const cells = [];
  const latStep = (north - south) / grid;
  const lngStep = (east - west) / grid;

  for (let r = 0; r < grid; r++) {
    for (let c = 0; c < grid; c++) {
      const cellSouth = (south + r * latStep).toFixed(4);
      const cellNorth = (south + (r + 1) * latStep).toFixed(4);
      const cellWest = (west + c * lngStep).toFixed(4);
      const cellEast = (west + (c + 1) * lngStep).toFixed(4);
      cells.push(`${cellNorth},${cellEast},${cellSouth},${cellWest}`);
    }
  }

  const uniqueMap = new Map();
  let totalReported = 0;
  let cellsOk = 0;
  let rateLimited = false;
  let lastErrorStatus = 502;
  let lastErrorDetail = "";

  // Consultar en lotes de 3 para no saturar el límite por segundo de Windy Free
  const batchSize = 3;
  for (let i = 0; i < cells.length; i += batchSize) {
    const batch = cells.slice(i, i + batchSize);
    const results = await Promise.allSettled(
      batch.map(cellBbox => fetchWindyCell(cellBbox, validCategory, env.WINDY_API_KEY))
    );

    for (const res of results) {
      if (res.status === "fulfilled") {
        const { ok, status, data, detail } = res.value;
        if (ok && data) {
          cellsOk++;
          totalReported += Number(data.total) || 0;
          const list = Array.isArray(data.webcams) ? data.webcams : [];
          for (const cam of list) {
            const id = cam.webcamId ?? cam.id ?? `${cam.location?.latitude},${cam.location?.longitude}`;
            if (!uniqueMap.has(String(id))) {
              uniqueMap.set(String(id), cam);
            }
          }
        } else {
          if (status === 429) rateLimited = true;
          lastErrorStatus = status || 502;
          lastErrorDetail = detail || "";
        }
      } else {
        lastErrorDetail = res.reason?.message || "Error de red";
      }
    }
  }

  if (cellsOk === 0) {
    return jsonResponse(
      {
        error: rateLimited
          ? "Windy API limitó temporalmente las peticiones (HTTP 429). Espera unos segundos o baja la cobertura a 2×2."
          : `Error de Windy API (${lastErrorStatus})`,
        detail: lastErrorDetail
      },
      lastErrorStatus
    );
  }

  const webcams = Array.from(uniqueMap.values());
  const payload = {
    total: totalReported,
    returned: webcams.length,
    grid,
    cellsOk,
    cellsTotal: cells.length,
    rateLimited,
    webcams
  };

  const response = new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": rateLimited ? "no-store" : "public, max-age=300",
      "Access-Control-Allow-Origin": "*"
    }
  });

  // Solo cachear respuestas completas sin rate limit
  if (!rateLimited && cellsOk === cells.length) {
    context.waitUntil(cache.put(cacheKey, response.clone()));
  }

  return response;
}

async function fetchWindyCell(cellBbox, category, apiKey) {
  const windyUrl = new URL("https://api.windy.com/webcams/api/v3/webcams");
  windyUrl.searchParams.set("bbox", cellBbox);
  windyUrl.searchParams.set("include", "categories,images,location,player,urls");
  windyUrl.searchParams.set("limit", "50");

  if (category) {
    windyUrl.searchParams.set("categories", category);
  }

  const upstream = await fetch(windyUrl.toString(), {
    headers: {
      "X-WINDY-API-KEY": apiKey,
      "Accept": "application/json"
    }
  });

  if (!upstream.ok) {
    return {
      ok: false,
      status: upstream.status,
      detail: await upstream.text()
    };
  }

  return {
    ok: true,
    status: 200,
    data: await upstream.json()
  };
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*"
    }
  });
}
