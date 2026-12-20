// functions/api/traffic.js
const NETWORKS = {
  // --- EE. UU. CALIFORNIA (CALTRANS HLS + FOTO) ---
  caltrans_la: {
    region: "EE. UU. · California (Video HLS)",
    name: "Los Ángeles (Caltrans D7)",
    city: "Los Ángeles, EE. UU.",
    mediaType: "Video HLS",
    center: [-118.2437, 34.0522],
    zoom: 10,
    url: "https://cwwp2.dot.ca.gov/data/d7/cctv/cctvStatusD07.json",
    parser: parseCaltrans
  },
  caltrans_sf: {
    region: "EE. UU. · California (Video HLS)",
    name: "San Francisco / Bahía (Caltrans D4)",
    city: "Área de la Bahía, EE. UU.",
    mediaType: "Video HLS",
    center: [-122.2711, 37.8044],
    zoom: 10,
    url: "https://cwwp2.dot.ca.gov/data/d4/cctv/cctvStatusD04.json",
    parser: parseCaltrans
  },
  caltrans_sd: {
    region: "EE. UU. · California (Video HLS)",
    name: "San Diego (Caltrans D11)",
    city: "San Diego, EE. UU.",
    mediaType: "Video HLS",
    center: [-117.1611, 32.7157],
    zoom: 10,
    url: "https://cwwp2.dot.ca.gov/data/d11/cctv/cctvStatusD11.json",
    parser: parseCaltrans
  },
  caltrans_oc: {
    region: "EE. UU. · California (Video HLS)",
    name: "Orange County (Caltrans D12)",
    city: "Orange County, EE. UU.",
    mediaType: "Video HLS",
    center: [-117.8311, 33.7175],
    zoom: 11,
    url: "https://cwwp2.dot.ca.gov/data/d12/cctv/cctvStatusD12.json",
    parser: parseCaltrans
  },
  caltrans_ie: {
    region: "EE. UU. · California (Video HLS)",
    name: "San Bernardino / Riverside (Caltrans D8)",
    city: "Inland Empire, EE. UU.",
    mediaType: "Video HLS",
    center: [-117.2898, 34.0522],
    zoom: 10,
    url: "https://cwwp2.dot.ca.gov/data/d8/cctv/cctvStatusD08.json",
    parser: parseCaltrans
  },
  caltrans_sac: {
    region: "EE. UU. · California (Video HLS)",
    name: "Sacramento / Tahoe (Caltrans D3)",
    city: "Sacramento, EE. UU.",
    mediaType: "Video HLS",
    center: [-121.4944, 38.5816],
    zoom: 10,
    url: "https://cwwp2.dot.ca.gov/data/d3/cctv/cctvStatusD03.json",
    parser: parseCaltrans
  },
  caltrans_sb: {
    region: "EE. UU. · California (Video HLS)",
    name: "Santa Bárbara / Costa Central (Caltrans D5)",
    city: "Costa Central CA, EE. UU.",
    mediaType: "Video HLS",
    center: [-120.4357, 35.2828],
    zoom: 9,
    url: "https://cwwp2.dot.ca.gov/data/d5/cctv/cctvStatusD05.json",
    parser: parseCaltrans
  },

  // --- EE. UU. Y CANADÁ (FOTO EN VIVO) ---
  nyc_dot: {
    region: "EE. UU. y Canadá (Foto en vivo)",
    name: "Nueva York (NYC DOT)",
    city: "Nueva York, EE. UU.",
    mediaType: "Foto 10s",
    center: [-73.9855, 40.758],
    zoom: 11,
    url: "https://webcams.nyctmc.org/api/cameras",
    parser: parseNyc
  },
  austin_tx: {
    region: "EE. UU. y Canadá (Foto en vivo)",
    name: "Austin, Texas (Open Data)",
    city: "Austin, EE. UU.",
    mediaType: "Foto 15s",
    center: [-97.7431, 30.2672],
    zoom: 11,
    url: "https://data.austintexas.gov/resource/b4k4-adkb.json?$limit=1000",
    parser: parseAustin
  },
  calgary_ca: {
    region: "EE. UU. y Canadá (Foto en vivo)",
    name: "Calgary, Canadá (Open Data)",
    city: "Calgary, Canadá",
    mediaType: "Foto 30s",
    center: [-114.0719, 51.0447],
    zoom: 11,
    url: "https://data.calgary.ca/resource/k7p9-kppz.json?$limit=500",
    parser: parseCalgary
  },

  // --- EUROPA ---
  tfl_london: {
    region: "Europa",
    name: "Londres (TfL JamCams)",
    city: "Londres, Reino Unido",
    mediaType: "Video MP4",
    center: [-0.1276, 51.5072],
    zoom: 11,
    url: "https://api.tfl.gov.uk/Place/Type/JamCam",
    parser: parseTfl
  },
  fintraffic_fi: {
    region: "Europa",
    name: "Finlandia (Fintraffic Carreteras)",
    city: "Finlandia",
    mediaType: "Foto 60s",
    center: [24.9384, 61.5],
    zoom: 6,
    fetcher: fetchFintraffic
  },

  // --- ASIA ---
  singapore_lta: {
    region: "Asia",
    name: "Singapur (LTA Autopistas)",
    city: "Singapur",
    mediaType: "Foto LTA",
    center: [103.8198, 1.3521],
    zoom: 11,
    url: "https://api.data.gov.sg/v1/transport/traffic-images",
    parser: parseSingapore
  }
};

export async function onRequestGet(context) {
  const { request } = context;
  const url = new URL(request.url);

  // 1. Devolver catálogo dinámico de redes para el menú del frontend
  if (url.searchParams.get("list") === "1" || !url.searchParams.get("network")) {
    const networks = Object.entries(NETWORKS).map(([key, cfg]) => ({
      key,
      region: cfg.region,
      name: cfg.name,
      mediaType: cfg.mediaType,
      center: cfg.center,
      zoom: cfg.zoom
    }));
    return new Response(JSON.stringify({ networks }), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }

  const networkKey = url.searchParams.get("network");
  const config = NETWORKS[networkKey];
  if (!config) {
    return jsonResponse({ error: "Red vial no soportada.", available: Object.keys(NETWORKS) }, 400);
  }

  // Caché de 3 minutos en Cloudflare Edge (1 min para Singapur por URLs con timestamp)
  const ttl = networkKey === "singapore_lta" ? 60 : 180;
  const cache = caches.default;
  const cacheKey = new Request(url.toString(), { method: "GET" });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  try {
    let cameras = [];
    if (typeof config.fetcher === "function") {
      cameras = await config.fetcher(networkKey, config);
    } else {
      const upstream = await fetch(config.url, {
        headers: {
          "Accept": "application/json",
          "User-Agent": "VisorCamarasPublicas/1.1 (+https://visor-camaras.pages.dev)"
        }
      });

      if (!upstream.ok) {
        return jsonResponse(
          { error: `El servidor de ${config.name} respondió HTTP ${upstream.status}.`, network: networkKey },
          upstream.status
        );
      }

      const raw = await upstream.json();
      cameras = config.parser(raw, networkKey, config);
    }

    const payload = {
      network: networkKey,
      name: config.name,
      mediaType: config.mediaType,
      total: cameras.length,
      cameras
    };

    const response = new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": `public, max-age=${ttl}`,
        "Access-Control-Allow-Origin": "*"
      }
    });

    context.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  } catch (err) {
    return jsonResponse(
      { error: `No se pudo conectar con ${config.name}.`, detail: err.message },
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

// --- PARSERS POR RED ---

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

function parseNyc(raw, networkKey, config) {
  const rows = Array.isArray(raw) ? raw : [];
  const list = [];

  for (const item of rows) {
    if (!item) continue;
    if (item.isOnline === false || String(item.isOnline).toLowerCase() === "false") continue;

    const lat = Number(item.latitude);
    const lng = Number(item.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) continue;

    const imageUrl = toHttps(item.imageUrl) || (item.id ? `https://webcams.nyctmc.org/api/cameras/${encodeURIComponent(item.id)}/image` : null);
    if (!imageUrl) continue;

    list.push({
      id: `${networkKey}_${item.id || list.length}`,
      network: config.name,
      title: item.name || "Cámara NYC",
      city: item.area ? `${item.area}, Nueva York` : config.city,
      lat,
      lng,
      hlsUrl: null,
      mp4Url: null,
      imageUrl,
      refreshSec: 10,
      hasVideo: false
    });
  }
  return list;
}

function parseAustin(raw, networkKey, config) {
  const rows = Array.isArray(raw) ? raw : [];
  const list = [];

  for (const item of rows) {
    if (!item) continue;
    if (String(item.camera_status || "").toUpperCase() === "TURNED_OFF") continue;

    const coords = item.location?.coordinates || item.coordinates?.coordinates;
    const lng = Array.isArray(coords) ? Number(coords[0]) : Number(item.location?.longitude);
    const lat = Array.isArray(coords) ? Number(coords[1]) : Number(item.location?.latitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const imageUrl = toHttps(item.screenshot_address);
    if (!imageUrl) continue;

    list.push({
      id: `${networkKey}_${item.camera_id || list.length}`,
      network: config.name,
      title: item.location_name || `Cámara Austin #${item.camera_id || list.length}`,
      city: config.city,
      lat,
      lng,
      hlsUrl: null,
      mp4Url: null,
      imageUrl,
      refreshSec: 15,
      hasVideo: false
    });
  }
  return list;
}

function parseCalgary(raw, networkKey, config) {
  const rows = Array.isArray(raw) ? raw : [];
  const list = [];

  for (const item of rows) {
    if (!item) continue;
    const coords = item.point?.coordinates || item.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;

    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const rawUrl = typeof item.camera_url === "string" ? item.camera_url : item.camera_url?.url;
    const imageUrl = toHttps(rawUrl);
    if (!imageUrl) continue;

    list.push({
      id: `${networkKey}_${list.length}_${Math.round(lat * 10000)}`,
      network: config.name,
      title: item.camera_location || item.camera_url?.description || "Cámara Calgary",
      city: item.quadrant ? `Calgary (${item.quadrant})` : config.city,
      lat,
      lng,
      hlsUrl: null,
      mp4Url: null,
      imageUrl,
      refreshSec: 30,
      hasVideo: false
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

async function fetchFintraffic(networkKey, config) {
  const headers = {
    "Accept": "application/json",
    "Digitraffic-User": "VisorCamarasPublicas/1.1"
  };

  const [stationsRes, dataRes] = await Promise.all([
    fetch("https://tie.digitraffic.fi/api/weathercam/v1/stations", { headers }),
    fetch("https://tie.digitraffic.fi/api/weathercam/v1/stations/data", { headers })
  ]);

  if (!stationsRes.ok) {
    throw new Error(`Fintraffic stations HTTP ${stationsRes.status}`);
  }

  const stationsJson = await stationsRes.json();
  const dataJson = dataRes.ok ? await dataRes.json() : { stations: [] };

  const presetMap = new Map();
  for (const st of (dataJson.stations || [])) {
    const firstPreset = Array.isArray(st.presets) && st.presets.length > 0 ? st.presets[0].id : null;
    if (st.id && firstPreset) presetMap.set(String(st.id), String(firstPreset));
  }

  const features = Array.isArray(stationsJson?.features) ? stationsJson.features : [];
  const list = [];

  for (const f of features) {
    const props = f?.properties;
    const coords = f?.geometry?.coordinates;
    if (!props || !Array.isArray(coords) || coords.length < 2) continue;
    if (props.collectionStatus === "REMOVED_TEMPORARILY") continue;

    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const stationId = String(props.id || "");
    const presetId = presetMap.get(stationId) || (stationId ? `${stationId}01` : null);
    if (!presetId) continue;

    list.push({
      id: `${networkKey}_${stationId || list.length}`,
      network: config.name,
      title: (props.name || stationId).replace(/_/g, " "),
      city: config.city,
      lat,
      lng,
      hlsUrl: null,
      mp4Url: null,
      imageUrl: `https://weathercam.digitraffic.fi/${encodeURIComponent(presetId)}.jpg`,
      refreshSec: 60,
      hasVideo: false
    });
  }
  return list;
}

function parseSingapore(raw, networkKey, config) {
  const cams = raw?.items?.[0]?.cameras;
  if (!Array.isArray(cams)) return [];
  const list = [];

  for (const cam of cams) {
    const lat = Number(cam?.location?.latitude);
    const lng = Number(cam?.location?.longitude);
    const imageUrl = toHttps(cam?.image);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !imageUrl) continue;

    list.push({
      id: `${networkKey}_${cam.camera_id || list.length}`,
      network: config.name,
      title: `Singapur Autopista · Cámara #${cam.camera_id || list.length}`,
      city: config.city,
      lat,
      lng,
      hlsUrl: null,
      mp4Url: null,
      imageUrl,
      refreshSec: 0, // URL con marca de tiempo fija; recarga la red para actualizar
      hasVideo: false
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
