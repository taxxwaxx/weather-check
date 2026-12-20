# SkyCast – Full-Stack Weather App

A full-stack weather measuring web app.

- **Backend:** Node.js + Express. It proxies the free [Open-Meteo](https://open-meteo.com/) APIs (forecast, geocoding, air quality), normalizes the data, and caches results for 10 minutes. **No API key needed.**
- **Frontend:** Vanilla HTML/CSS/JS served by Express from `public/`.

## Features

- City search with live suggestions
- "Use my location" button (browser geolocation)
- Current temperature, feels-like, humidity, wind (with direction), pressure, cloud cover, UV index, air quality (US AQI), sunrise/sunset
- Next-24-hours temperature chart and hourly strip
- 7-day forecast with rain chance
- °C / °F toggle (remembered)
- Day/night theme, responsive layout

## Project structure

```
weather-app/
├── package.json
├── server.js          # Express API + static file server
├── README.md
└── public/
    ├── index.html
    ├── style.css
    └── app.js
```

## Run it

Requires Node.js 18 or newer.

```bash
cd weather-app
npm install
npm start
```

Open http://localhost:3000

Use another port with `PORT=8080 npm start` (on Windows PowerShell: `$env:PORT=8080; npm start`).

## API endpoints

| Endpoint | Description |
| --- | --- |
| `GET /api/health` | Health check |
| `GET /api/search?q=London` | Find places by name |
| `GET /api/weather?lat=51.5&lon=-0.12&units=metric` | Current, hourly, and 7-day weather (`units` = `metric` or `imperial`) |
