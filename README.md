# FX Convert — Currency Converter

🇬🇧 English · [🇷🇺 Русский](README.ru.md)

A responsive currency converter built with HTML5, CSS and vanilla JavaScript. No build step, no dependencies.

**Live demo:** [https://juntyyzx.github.io/currency-converter/](https://juntyyzx.github.io/currency-converter/)

## Features

- Convert between currencies using live exchange rates
- 160+ currencies from the API, including KGS (som) and RUB (ruble)
- Save conversions with your own names (stored in the browser, `localStorage`)
- Shopping lists: add items priced in different currencies and get one total in the currency you choose
- Four tabs: Convert, Rates (all currencies vs. a base), Lists and Saved
- Swap currencies in one click
- Searchable currency picker
- Popular rates panel for the selected base currency
- On-screen keypad on mobile, keyboard input on desktop
- Responsive layout with automatic dark theme
- Hourly rate cache, background refresh and request timeout
- Demo-rates fallback when the API is unreachable

## Project structure

```
├── index.html   # markup
├── styles.css   # styles, light/dark theme, responsive layout
├── app.js       # config, API layer, state, rendering, events
└── .github/workflows/   # GitHub Pages deployment (GitHub Actions)
```

## Getting started

Clone the repository and open `index.html` in a browser. If requests are blocked when opening the file directly, run a local server:

```bash
python3 -m http.server 8000   # or: npx serve
```

Then open http://localhost:8000.

## API

Rates come from [ExchangeRate-API](https://www.exchangerate-api.com):

| Mode | When | Endpoint |
|------|------|----------|
| Open access | `API_KEY` is empty (default) | `GET {OPEN_URL}/{BASE}` — no key, updated once a day, attribution required |
| Keyed | `API_KEY` is set | `GET {KEYED_URL}/{API_KEY}/latest/{BASE}` — 1,500 requests/month on the free plan |

Settings live in the `CONFIG` block at the top of `app.js`:

| Option | Default | Description |
|--------|---------|-------------|
| `API_KEY` | `''` | Switches to the keyed endpoint when set |
| `CACHE_MS` | 1 hour | Minimum time between requests for the same base currency |
| `REFRESH_MS` | 1 hour | Background refresh interval |
| `REQUEST_TIMEOUT_MS` | 8 s | Aborts a hanging request |
| `FALLBACK_TO_MOCK` | `true` | Show demo rates when the API fails |

All network code is isolated in `RatesApi`. The UI only calls `RatesApi.getRates(base)` and expects:

```js
{ base: 'USD', rates: { EUR: 0.92 }, updatedAt: Date, nextUpdateAt: Date | null, source: 'live' | 'mock' }
```

To switch provider, change the URLs in `CONFIG` and adapt `normalize()`.

When the API fails, the badge shows **Demo rates (offline)** and the error is displayed under the converter. **Live rates** means the data came from the server.

> **Attribution:** the open endpoint requires a link back to ExchangeRate-API (e.g. "Rates By Exchange Rate API" in the footer).
>
> **Security:** a key placed in client-side code is visible to anyone. For production, proxy requests through your own backend.

## Deployment

The site is deployed to GitHub Pages with GitHub Actions on every push.

## Design

Designed in Figma: converter, rates, lists, saved conversions and currency picker, for mobile and desktop.

## Roadmap

- Rate history and charts
- Rate change percentage from a historical endpoint
- More 