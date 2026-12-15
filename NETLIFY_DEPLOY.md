# QAZI AI — Netlify Deployment Guide (No Login / Direct Open / OTA Admin Updates)

This package contains the complete login-free QAZI AI source code configured for Netlify (`netlify.toml` + `netlify/functions/api.ts`) with Over-The-Air (OTA) Admin Panel control so you can update your live app and Android WebView APK without rebuilding.

## Key Included Features
- **No Google Login / No Firebase Auth / No Sign In**: Opens directly to the home screen for everyone.
- **OTA Admin Panel Control (No New APK Needed)**: Protected by Admin password (`QAZI123` default, or `ADMIN_PASSCODE` env var). Change App Name, Colors, Logo, Chat Placeholder (e.g. `Message`), Home Page Headline/Subtitle, and Add/Delete Tools for all users immediately.
- **WhatsApp-Style Photo/Screenshot Chat**: Dedicated photo upload button, clipboard paste, drag-and-drop, inline chat thumbnails, and Gemini vision answers.
- **Live Pakistan Weather**: Built-in `wttr.in` lookup (including Khal Bala near Havelian, Pakistan).
- **PWA Support**: Valid `manifest.json` (`192x192` & `512x512` PNG icons) and offline service worker.

## How to Deploy on Netlify
1. Extract this ZIP into a folder and push it to GitHub (or deploy via Netlify CLI: `npm install && npx netlify-cli deploy --prod --build`).
2. In **Netlify Dashboard → Site Configuration → Build & deploy**:
   - **Build command**: `npm run build`
   - **Publish directory**: `dist`
   - **Functions directory**: `netlify/functions` (auto-detected from `netlify.toml`)
3. In **Site Configuration → Environment variables**, add:
   - `GEMINI_API_KEY` = your Gemini API key
   - `ADMIN_PASSCODE` = optional custom admin password (defaults to `QAZI123`)
   - *(Optional for permanent cloud settings across serverless cold starts on Netlify)*: add `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` (from free Upstash Redis) **or** `JSONBIN_BIN_ID` + `JSONBIN_API_KEY`.
4. Trigger **Deploy site**.

> Note: Real-time WebSocket voice (`/ws/live`) requires a Node server (`npm start` via `server.ts`), while AI Chat, Photo Vision, Weather, TTS, Transcription, Image Studio, Tools Hub, and Cloud OTA Admin Panel all run natively on Netlify Functions (`/api/*`).
