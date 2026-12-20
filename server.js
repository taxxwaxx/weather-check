const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

const GEO_URL = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const AIR_URL = "https://air-quality-api.open-meteo.com/v1/air-quality";

// ---- tiny in-memory cache (10 minutes) ----
const cache = new Map();
const TTL_MS = 10 * 60 * 1000;

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.time > TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.data;
}
function cacheSet(key, data) {
  cache.set(key, { time: Date.now(), data });
}

async function getJson(url) {
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    throw new Error(`Upstream error ${res.status}`);
  }
  return res.json();
}

// WMO weather code -> description + icon
const WEATHER_CODES = {
  0: ["Clear sky", "☀️"],
  1: ["Mainly clear", "🌤️"],
  2: ["Partly cloudy", "⛅"],
  3: ["Overcast", "☁️"],
  45: ["Fog", "🌫️"],
  48: ["Rime fog", "🌫️"],
  51: ["Light drizzle", "🌦️"],
  53: ["Drizzle", "🌦️"],
  55: ["Heavy drizzle", "🌧️"],
  56: ["Freezing drizzle", "🌧️"],
  57: ["Heavy freezing drizzle", "🌧️"],
  61: ["Light rain", "🌦️"],
  63: ["Rain", "🌧️"],
  65: ["Heavy rain", "🌧️"],
  66: ["Freezing rain", "🌧️"],
  67: ["Heavy freezing rain", "🌧️"],
  71: ["Light snow", "🌨️"],
  73: ["Snow", "🌨️"],
  75: ["Heavy snow", "❄️"],
  77: ["Snow grains", "❄️"],
  80: ["Light showers", "🌦️"],
  81: ["Showers", "🌧️"],
  82: ["Violent showers", "⛈️"],
  85: ["Snow showers", "🌨️"],
  86: ["Heavy snow showers", "❄️"],
  95: ["Thunderstorm", "⛈️"],
  96: ["Thunderstorm with hail", "⛈️"],
  99: ["Severe thunderstorm with hail", "⛈️"],
};

function describe(code) {
  const [label, icon] = WEATHER_CODES[code] || ["Unknown", "❓"];
  return { label, icon };
}

app.use(express.static(path.join(__dirname, "public")));

// Health check
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", time: new Date().toISOString() });
});

// City search -> list of matching places
app.get("/api/search", async (req, res) => {
  const q = (req.query.q || "").toString().trim();
  if (q.length < 2) {
    return res.status(400).json({ error: "Query must be at least 2 characters." });
  }
  try {
    const key = `search:${q.toLowerCase()}`;
    let results = cacheGet(key);
    if (!results) {
      const data = await getJson(
        `${GEO_URL}?name=${encodeURIComponent(q)}&count=6&language=en&format=json`
      );
      results = (data.results || []).map((r) => ({
        name: r.name,
        admin1: r.admin1 || "",
        country: r.country || "",
        latitude: r.latitude,
        longitude: r.longitude,
        timezone: r.timezone,
      }));
      cacheSet(key, results);
    }
    res.json({ results });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: "Could not search for locations right now." });
  }
});

// Weather for coordinates
app.get("/api/weather", async (req, res) => {
  const lat = parseFloat(req.query.lat);
  const lon = parseFloat(req.query.lon);
  const units = req.query.units === "imperial" ? "imperial" : "metric";

  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    return res.status(400).json({ error: "Valid lat and lon are required." });
  }

  const key = `weather:${lat.toFixed(2)}:${lon.toFixed(2)}:${units}`;
  const cached = cacheGet(key);
  if (cached) return res.json({ ...cached, cached: true });

  const tempUnit = units === "imperial" ? "fahrenheit" : "celsius";
  const windUnit = units === "imperial" ? "mph" : "kmh";
  const precipUnit = units === "imperial" ? "inch" : "mm";

  const forecastParams = new URLSearchParams({
    latitude: lat,
    longitude: lon,
    current:
      "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m",
    hourly: "temperature_2m,precipitation_probability,weather_code",
    daily:
      "weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,uv_index_max,precipitation_sum,precipitation_probability_max,wind_speed_10m_max",
    temperature_unit: tempUnit,
    wind_speed_unit: windUnit,
    precipitation_unit: precipUnit,
    timezone: "auto",
    forecast_days: "7",
  });

  try {
    const [forecast, air] = await Promise.all([
      getJson(`${FORECAST_URL}?${forecastParams}`),
      getJson(`${AIR_URL}?latitude=${lat}&longitude=${lon}&current=us_aqi,pm2_5,pm10`).catch(() => null),
    ]);

    const c = forecast.current;
    const cur = describe(c.weather_code);

    // Next 24 hours starting from the current hour
    const nowIso = c.time;
    let startIdx = forecast.hourly.time.findIndex((t) => t >= nowIso);
    if (startIdx < 0) startIdx = 0;
    const hourly = forecast.hourly.time.slice(startIdx, startIdx + 24).map((t, i) => {
      const idx = startIdx + i;
      const d = describe(forecast.hourly.weather_code[idx]);
      return {
        time: t,
        temp: forecast.hourly.temperature_2m[idx],
        precipChance: forecast.hourly.precipitation_probability[idx],
        icon: d.icon,
        label: d.label,
      };
    });

    const daily = forecast.daily.time.map((t, i) => {
      const d = describe(forecast.daily.weather_code[i]);
      return {
        date: t,
        icon: d.icon,
        label: d.label,
        max: forecast.daily.temperature_2m_max[i],
        min: forecast.daily.temperature_2m_min[i],
        sunrise: forecast.daily.sunrise[i],
        sunset: forecast.daily.sunset[i],
        uvMax: forecast.daily.uv_index_max[i],
        precipSum: forecast.daily.precipitation_sum[i],
        precipChance: forecast.daily.precipitation_probability_max[i],
        windMax: forecast.daily.wind_speed_10m_max[i],
      };
    });

    const payload = {
      location: { latitude: forecast.latitude, longitude: forecast.longitude, timezone: forecast.timezone },
      units: {
        temp: units === "imperial" ? "°F" : "°C",
        wind: units === "imperial" ? "mph" : "km/h",
        precip: units === "imperial" ? "in" : "mm",
        pressure: "hPa",
      },
      current: {
        time: c.time,
        temp: c.temperature_2m,
        feelsLike: c.apparent_temperature,
        humidity: c.relative_humidity_2m,
        pressure: c.pressure_msl,
        cloudCover: c.cloud_cover,
        precipitation: c.precipitation,
        windSpeed: c.wind_speed_10m,
        windDirection: c.wind_direction_10m,
        isDay: !!c.is_day,
        icon: cur.icon,
        label: cur.label,
        uv: forecast.daily.uv_index_max[0],
        sunrise: forecast.daily.sunrise[0],
        sunset: forecast.daily.sunset[0],
        aqi: air && air.current ? air.current.us_aqi : null,
        pm25: air && air.current ? air.current.pm2_5 : null,
      },
      hourly,
      daily,
    };

    cacheSet(key, payload);
    res.json(payload);
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: "Could not fetch weather data right now." });
  }
});

app.use("/api", (req, res) => res.status(404).json({ error: "Not found" }));

app.listen(PORT, () => {
  console.log(`Weather app running at http://localhost:${PORT}`);
});
