// functions/api/custom.js
export async function onRequestGet(context) {
  const { env } = context;

  if (!env.DB) {
    return jsonResponse(
      {
        ok: false,
        error: "Falta enlazar la base de datos D1 con la variable DB en Cloudflare Pages (Settings → Bindings)."
      },
      503
    );
  }

  try {
    const { results } = await env.DB.prepare(
      `SELECT id, record_kind, title, city, lat, lng, heading,
              stream_type, video_id, channel_id, stream_url, source_label, refresh_sec,
              camera_type, mount, operator, notes, created_at
       FROM user_cameras
       ORDER BY created_at DESC
       LIMIT 2000`
    ).all();

    const cameras = (results || []).map(rowToCamera);
    return jsonResponse({ ok: true, mode: "d1", total: cameras.length, cameras }, 200);
  } catch (err) {
    return jsonResponse(
      {
        ok: false,
        error: "Error consultando D1. Verifica que ejecutaste el SQL CREATE TABLE user_cameras.",
        detail: err.message
      },
      500
    );
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const guardError = checkWriteAccess(request, env);
  if (guardError) return guardError;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: "JSON inválido en el cuerpo de la petición." }, 400);
  }

  const rawItems = Array.isArray(body?.batch) ? body.batch : [body];
  if (rawItems.length === 0 || rawItems.length > 100) {
    return jsonResponse({ ok: false, error: "Envía entre 1 y 100 cámaras por petición." }, 400);
  }

  const normalized = [];
  for (const item of rawItems) {
    const parsed = validateAndNormalize(item);
    if (parsed.error) {
      return jsonResponse({ ok: false, error: parsed.error }, 400);
    }
    normalized.push(parsed.cam);
  }

  try {
    const stmt = env.DB.prepare(
      `INSERT OR REPLACE INTO user_cameras (
        id, record_kind, title, city, lat, lng, heading,
        stream_type, video_id, channel_id, stream_url, source_label, refresh_sec,
        camera_type, mount, operator, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const statements = normalized.map(c =>
      stmt.bind(
        c.id,
        c.recordKind,
        c.title,
        c.city,
        c.lat,
        c.lng,
        c.heading,
        c.type,
        c.videoId,
        c.channelId,
        c.streamUrl,
        c.sourceLabel,
        c.refreshSec,
        c.cameraType,
        c.mount,
        c.operator,
        c.notes,
        c.createdAt
      )
    );

    await env.DB.batch(statements);

    return jsonResponse(
      {
        ok: true,
        saved: normalized.length,
        camera: normalized.length === 1 ? normalized[0] : undefined,
        cameras: normalized
      },
      201
    );
  } catch (err) {
    return jsonResponse({ ok: false, error: "No se pudo guardar en D1.", detail: err.message }, 500);
  }
}

export async function onRequestDelete(context) {
  const { request, env } = context;

  const guardError = checkWriteAccess(request, env);
  if (guardError) return guardError;

  const url = new URL(request.url);
  const id = (url.searchParams.get("id") || "").trim();
  if (!id || id.length > 100) {
    return jsonResponse({ ok: false, error: "Parámetro id inválido." }, 400);
  }

  try {
    await env.DB.prepare("DELETE FROM user_cameras WHERE id = ?").bind(id).run();
    return jsonResponse({ ok: true, deletedId: id }, 200);
  } catch (err) {
    return jsonResponse({ ok: false, error: "No se pudo eliminar en D1.", detail: err.message }, 500);
  }
}

function checkWriteAccess(request, env) {
  if (!env.DB) {
    return jsonResponse(
      { ok: false, error: "Falta enlazar D1 con el nombre DB en Cloudflare Pages." },
      503
    );
  }
  if (!env.ADMIN_PIN || !String(env.ADMIN_PIN).trim()) {
    return jsonResponse(
      { ok: false, error: "Configura la variable de entorno ADMIN_PIN en Cloudflare Pages para habilitar el guardado." },
      500
    );
  }
  const provided = (request.headers.get("X-Admin-Pin") || "").trim();
  if (!provided || provided !== String(env.ADMIN_PIN).trim()) {
    return jsonResponse({ ok: false, error: "PIN de administrador incorrecto." }, 401);
  }
  return null;
}

function isSafeHttpUrl(str) {
  try {
    const u = new URL(str);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function validateAndNormalize(input) {
  if (!input || typeof input !== "object") {
    return { error: "Datos de cámara vacíos." };
  }

  const recordKind = input.recordKind === "physical" ? "physical" : "stream";
  const title = String(input.title || "").trim().slice(0, 140);
  if (!title) return { error: "El nombre de la cámara es obligatorio." };

  const lat = Number(input.lat);
  const lng = Number(input.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -85 || lat > 85 || lng < -180 || lng > 180) {
    return { error: "Coordenadas fuera de rango." };
  }

  let heading = null;
  if (input.heading !== null && input.heading !== undefined && input.heading !== "") {
    const h = Number(input.heading);
    if (Number.isFinite(h) && h >= 0 && h <= 360) heading = h % 360;
  }

  const streamUrl = String(input.streamUrl || "").trim().slice(0, 600);
  const streamType = String(input.type || "").trim().slice(0, 30);

  if (recordKind === "stream") {
    const allowedTypes = ["youtube", "youtube_channel", "hls", "mp4", "image", "iframe"];
    if (!allowedTypes.includes(streamType)) {
      return { error: "Tipo de stream no válido." };
    }
    if (streamUrl && !isSafeHttpUrl(streamUrl)) {
      return { error: "URL de stream inválida (debe iniciar con https:// o http://)." };
    }
  }

  const safeId = String(input.id || `${recordKind === "physical" ? "ph" : "st"}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 80);

  const cam = {
    id: safeId || `cam-${Date.now()}`,
    recordKind,
    title,
    city: String(input.city || "").trim().slice(0, 100),
    lat,
    lng,
    heading,
    type: recordKind === "stream" ? streamType : "",
    videoId: recordKind === "stream" ? String(input.videoId || "").trim().slice(0, 32) : "",
    channelId: recordKind === "stream" ? String(input.channelId || "").trim().slice(0, 40) : "",
    streamUrl: recordKind === "stream" ? streamUrl : "",
    sourceLabel: String(input.sourceLabel || (recordKind === "physical" ? "Mi reporte físico" : "En Vivo")).trim().slice(0, 50),
    refreshSec: recordKind === "stream" ? Math.max(0, Math.min(300, parseInt(input.refreshSec || 0, 10) || 0)) : 0,
    cameraType: recordKind === "physical" ? String(input.cameraType || "Fija / CCTV").trim().slice(0, 60) : "",
    mount: recordKind === "physical" ? String(input.mount || "Poste").trim().slice(0, 60) : "",
    operator: recordKind === "physical" ? String(input.operator || "No especificado").trim().slice(0, 80) : "",
    notes: recordKind === "physical" ? String(input.notes || "").trim().slice(0, 300) : "",
    createdAt: Number.isFinite(Number(input.createdAt)) ? Number(input.createdAt) : Date.now()
  };

  return { cam };
}

function rowToCamera(r) {
  return {
    id: r.id,
    recordKind: r.record_kind,
    title: r.title,
    city: r.city || "",
    country: "",
    lat: Number(r.lat),
    lng: Number(r.lng),
    heading: r.heading !== null && r.heading !== undefined ? Number(r.heading) : null,
    type: r.stream_type || "",
    videoId: r.video_id || undefined,
    channelId: r.channel_id || undefined,
    streamUrl: r.stream_url || "",
    sourceLabel: r.source_label || "",
    refreshSec: Number(r.refresh_sec) || 0,
    cameraType: r.camera_type || "",
    mount: r.mount || "",
    operator: r.operator || "",
    notes: r.notes || "",
    createdAt: Number(r.created_at) || 0,
    isMine: true
  };
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*"
    }
  });
}
