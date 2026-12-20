// functions/api/traffic.js
const NETWORKS = {
  caltrans_la: {
    name: "Caltrans Los Ángeles",
    city: "Los Ángeles, EE. UU.",
    url: "https://cwwp2.dot.ca.gov/data/d7/cctv/cctvStatusD07.json",
    parser: parseCaltrans
  },
  caltrans_sf: {
    name: "Caltrans San Francisco / Bahía",
    city: "Área de la Bahía, EE. UU.",
    url: "https://cwwp2.dot.ca.gov/data/d4/cctv/cctvStatusD04.json",
    parser: parseCaltrans
  },
  caltrans_sd: {
    name: "Caltrans San Diego",
    city: "San Diego, EE. UU.",
    url: "https://cwwp2.dot.ca.gov/data/d11/cctv/cctvStatusD11.json",
    parser: parseCaltrans
  },
  tfl_london: {
    name: "TfL JamCams Londres",
    city: "Londres, Reino Unido",
    url: "https://api.tfl.gov.uk/Place/Type/JamCam",
    parser: parseTfl
  }
};

export async function onRequestGet(context) {
  const { request } = context;
  const url = new URL(request.url);
  const networkKey = url.searchParams.get("network") || "";

  const config = NETWORKS[networkKey];
  if (!config) {
    return jsonResponse(
      {
        error: "Red no soportada.",
        available: Object.keys(NETWORKS)
      },
      400
    );
  }

  // Caché de 3 minutos en Cloudflare Edge
  const cache = caches.default;
  const cacheKey = new Request(url.toString(), { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  try {
    const upstream = await fetch(config.url, {
      headers: {
        "Accept": "application/json",
        "User-Agent": "VisorCamarasPublicas/1.0 (+https://visor-camaras.pages.dev)"
      }
    });

    if (!upstream.ok) {
      return jsonResponse(
        {
          error: `El servidor de ${config.name} respondió HTTP ${upstream.status}.`,
          network: networkKey
        },
        upstream.status
      );
    }

    const raw = await upstream.json();
    const cameras = config.parser(raw, networkKey, config);

    const payload = {
      network: networkKey,
      name: config.name,
      total: cameras.length,
      cameras
    };

    const response = new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=180",
        "Access-Control-Allow-Origin": "*"
      }
    });

    context.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  } catch (err) {
    return jsonResponse(
      {
        error: `No se pudo conectar con ${config.name}.`,
        detail: err.message
      },
      502
    );
  }
}

function toHttps(value) {
  if (!value || typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "not reported") return null;
  if (trimmed.startsWith("https://")) return trimmed;
  if (trimmed.startsWith("http://")) return "https://" + trimmed.slice(7);
  return null;
}

function parseCaltrans(raw, networkKey, config) {
  const rows = Array.isArray(raw?.data) ? raw.data : [];
  const list = [];

  for (const row of rows) {
    const c = row?.cctv;
    if (!c) continue;
    if (String(c.inService).toLowerCase() === "false") continue;

    const lat = Number(c.location?.latitude);
    const lng = Number(c.location?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue;

    const hlsUrl = toHttps(c.imageData?.streamingVideoURL);
    const imageUrl = toHttps(c.imageData?.static?.currentImageURL);
    if (!hlsUrl && !imageUrl) continue;

    const route = c.location?.route ? `${c.location.route} ` : "";
    const dir = c.location?.direction ? `(${c.location.direction}) ` : "";
    const name = c.location?.locationName || "Cámara Vial";
    const place = c.location?.nearbyPlace || config.city;

    list.push({
      id: `${networkKey}_${c.index || list.length}`,
      network: config.name,
      title: `${route}${dir}${name}`.trim(),
      city: place,
      lat,
      lng,
      hlsUrl,
      mp4Url: null,
      imageUrl,
      refreshSec: 45,
      hasVideo: Boolean(hlsUrl)
    });
  }

  return list;
}

function parseTfl(raw, networkKey, config) {
  const rows = Array.isArray(raw) ? raw : [];
  const list = [];

  for (const item of rows) {
    const lat = Number(item?.lat);
    const lng = Number(item?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const props = Array.isArray(item.additionalProperties) ? item.additionalProperties : [];
    const propMap = {};
    for (const p of props) {
      if (p?.key) propMap[p.key] = p.value;
    }

    if (String(propMap.available).toLowerCase() === "false") continue;

    const mp4Url = toHttps(propMap.videoUrl);
    const imageUrl = toHttps(propMap.imageUrl);
    if (!mp4Url && !imageUrl) continue;

    list.push({
      id: `${networkKey}_${item.id || list.length}`,
      network: config.name,
      title: item.commonName || "JamCam Londres",
      city: config.city,
      lat,
      lng,
      hlsUrl: null,
      mp4Url,
      imageUrl,
      refreshSec: 90,
      hasVideo: Boolean(mp4Url)
    });
  }

  return list;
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
