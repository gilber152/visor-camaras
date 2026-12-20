// functions/api/surveillance.js
const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter"
];

const CARDINAL_TO_DEG = {
  N: 0, NNE: 22.5, NE: 45, ENE: 67.5,
  E: 90, ESE: 112.5, SE: 135, SSE: 157.5,
  S: 180, SSW: 202.5, SW: 225, WSW: 247.5,
  W: 270, WNW: 292.5, NW: 315, NNW: 337.5
};

export async function onRequestGet(context) {
  const { request } = context;
  const url = new URL(request.url);
  const bboxParam = url.searchParams.get("bbox"); // north,east,south,west

  if (!bboxParam || !/^-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(bboxParam)) {
    return jsonResponse({ error: "Parámetro bbox inválido. Usa: north,east,south,west" }, 400);
  }

  const [north, east, south, west] = bboxParam.split(",").map(Number);
  if (![north, east, south, west].every(Number.isFinite) || north <= south || east <= west) {
    return jsonResponse({ error: "Coordenadas bbox fuera de rango." }, 400);
  }

  // Evitar consultas masivas que provocan timeout/429 en Overpass
  if ((north - south) > 0.45 || (east - west) > 0.55) {
    return jsonResponse(
      { error: "Área demasiado amplia. Acerca el mapa a una ciudad o sector (zoom 12+) antes de escanear cámaras físicas." },
      400
    );
  }

  // Redondear bbox a 3 decimales (~110 m) para maximizar aciertos de caché en Edge
  const rNorth = north.toFixed(3);
  const rEast = east.toFixed(3);
  const rSouth = south.toFixed(3);
  const rWest = west.toFixed(3);

  const cache = caches.default;
  const normalizedUrl = new URL(request.url);
  normalizedUrl.searchParams.set("bbox", `${rNorth},${rEast},${rSouth},${rWest}`);
  const cacheKey = new Request(normalizedUrl.toString(), { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  // Overpass QL exige el orden estricto: (south,west,north,east)
  const overpassBox = `${rSouth},${rWest},${rNorth},${rEast}`;
  const query = `
[out:json][timeout:18];
(
  node["man_made"="surveillance"](${overpassBox});
  way["man_made"="surveillance"](${overpassBox});
  node["highway"="speed_camera"](${overpassBox});
);
out center 600;
`.trim();

  let rawData = null;
  let lastStatus = 502;
  let lastError = "Sin respuesta de servidores Overpass.";

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const upstream = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "Accept": "application/json",
          "User-Agent": "VisorCamarasPublicas/1.2 (+https://visor-camaras.pages.dev)"
        },
        body: `data=${encodeURIComponent(query)}`
      });

      if (upstream.ok) {
        rawData = await upstream.json();
        break;
      }

      lastStatus = upstream.status;
      lastError = `Overpass respondió HTTP ${upstream.status}`;
    } catch (err) {
      lastError = err.message;
    }
  }

  if (!rawData) {
    return jsonResponse(
      {
        error: lastStatus === 429 || lastStatus === 504
          ? "OpenStreetMap Overpass está saturado en este momento. Acerca más el mapa o reintenta en unos segundos."
          : `No se pudo consultar OpenStreetMap (${lastError}).`
      },
      lastStatus
    );
  }

  const elements = Array.isArray(rawData.elements) ? rawData.elements : [];
  const cameras = [];

  for (const el of elements) {
    const lat = Number(el.lat ?? el.center?.lat);
    const lng = Number(el.lon ?? el.center?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const tags = el.tags || {};
    const isSpeedCamera = tags.highway === "speed_camera";
    const survType = String(tags["surveillance:type"] || "").trim();
    const camType = String(tags["camera:type"] || "").trim();
    const isAlpr = /alpr|anpr|lpr/i.test(`${survType} ${camType} ${tags.description || ""}`);

    let category = "Vigilancia física (CCTV)";
    if (isSpeedCamera) category = "Radar de velocidad";
    else if (isAlpr) category = "Lector de placas (ALPR)";
    else if (tags["surveillance:zone"] === "traffic") category = "Cámara vial física";

    const direction = parseDirection(tags["camera:direction"] || tags.direction);
    const title = tags.name || tags.description || (tags.operator ? `${category} · ${tags.operator}` : category);

    cameras.push({
      id: `${el.type}_${el.id}`,
      osmType: el.type,
      osmId: el.id,
      title,
      category,
      isSpeedCamera,
      isAlpr,
      cameraType: camType || survType || "No especificado",
      mount: tags["camera:mount"] || "No especificado",
      zone: tags["surveillance:zone"] || tags.surveillance || "Vía pública",
      operator: tags.operator || "No registrado",
      manufacturer: tags.manufacturer || tags.brand || "No registrado",
      maxspeed: tags.maxspeed || null,
      direction,
      lat,
      lng,
      osmUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`
    });
  }

  const payload = {
    total: cameras.length,
    truncated: cameras.length >= 600,
    cameras
  };

  const response = new Response(JSON.stringify(payload), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=1800",
      "Access-Control-Allow-Origin": "*"
    }
  });

  context.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

function parseDirection(raw) {
  if (!raw || typeof raw !== "string") return null;
  const clean = raw.trim().toUpperCase();
  if (!clean) return null;

  if (Object.prototype.hasOwnProperty.call(CARDINAL_TO_DEG, clean)) {
    return CARDINAL_TO_DEG[clean];
  }

  // Rango angular (ej. "90-180") -> toma el punto medio
  const rangeMatch = clean.match(/^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]) % 360;
    const b = Number(rangeMatch[2]) % 360;
    const diff = ((b - a + 540) % 360) - 180;
    return Math.round(((a + diff / 2 + 360) % 360) * 10) / 10;
  }

  const num = Number(clean.replace("°", ""));
  if (Number.isFinite(num) && num >= 0 && num <= 360) {
    return num % 360;
  }

  return null;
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
