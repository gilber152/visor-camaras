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
  const bbox = url.searchParams.get("bbox"); // Formato esperado: north,east,south,west
  const categories = url.searchParams.get("categories") || "";

  // Validación básica del bbox para evitar llamadas inválidas a Windy
  if (!bbox || !/^-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(bbox)) {
    return jsonResponse({ error: "Parámetro bbox inválido. Usa: north,east,south,west" }, 400);
  }

  // Clave de caché en Cloudflare Edge (5 minutos para no superar el TTL de 10 min de Windy Free)
  const cache = caches.default;
  const cacheKey = new Request(url.toString(), { method: "GET" });
  const cachedResponse = await cache.match(cacheKey);
  if (cachedResponse) {
    return cachedResponse;
  }

  const windyUrl = new URL("https://api.windy.com/webcams/api/v3/webcams");
  windyUrl.searchParams.set("bbox", bbox);
  windyUrl.searchParams.set("include", "categories,images,location,player,urls");
  windyUrl.searchParams.set("limit", "50");

  // Solo enviar categoría si el usuario seleccionó una específica
  const allowedCategories = ["traffic", "meteo", "city", "coast", "airport", "beach", "mountain"];
  if (categories && allowedCategories.includes(categories)) {
    windyUrl.searchParams.set("categories", categories);
  }

  try {
    const upstream = await fetch(windyUrl.toString(), {
      headers: {
        "X-WINDY-API-KEY": env.WINDY_API_KEY,
        "Accept": "application/json"
      }
    });

    if (!upstream.ok) {
      const detail = await upstream.text();
      return jsonResponse(
        { error: `Error de Windy API (${upstream.status})`, detail },
        upstream.status
      );
    }

    const data = await upstream.json();

    const response = new Response(JSON.stringify(data), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=300",
        "Access-Control-Allow-Origin": "*"
      }
    });

    context.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  } catch (err) {
    return jsonResponse({ error: "No se pudo conectar con Windy API.", detail: err.message }, 502);
  }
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
