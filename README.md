# Finanzas 2027 — Carga rápida

Aplicación web estática (mobile-first, sin backend ni build step) publicada en **GitHub Pages** y conectada directamente a tu planilla **`FINANZAS 2027.`** de Google Sheets mediante **Google Identity Services (OAuth 2.0)** y **Google Sheets API v4**.

- **Web en vivo:** https://matiassanso.github.io/finanzas-2027/
- **Planilla conectada:** https://docs.google.com/spreadsheets/d/1HEjc_YyXkRX1hoVCCNaQ47tA7IPIr-1WNnGZ9LCHOPE/edit

## Características

- **Respeta todas tus fórmulas:** lee las filas `3–50` de cada pestaña mensual (`ENERO 2027` a `DICIEMBRE 2027`), busca la primera fila vacía y escribe **únicamente** en las columnas `A:G` (nunca usa `:append` ni pisa `H:J`).
- **Configuración dinámica desde `CONFIG`:** categorías (`A2:A`), medios de pago (`C2:C`) y gastos fijos (`E2:F`) listos para precargar con un toque.
- **Control de `CUOTAS 2027`:** filtro por estado (`Pendiente`, `Pagado`, `Todas`) y cambio de estado con confirmación previa.
- **Privacidad y seguridad:**
  - Tu planilla sigue siendo **100% privada**.
  - Usa únicamente el alcance `https://www.googleapis.com/auth/spreadsheets`.
  - El token de acceso OAuth vive **solo en memoria** (nunca en `localStorage`, `sessionStorage` ni cookies).
  - Muestra un diálogo de confirmación antes de **cada** escritura en Sheets.

## Configuración inicial (una sola vez)

1. En **Google Cloud Console**, asegurate de tener habilitada **Google Sheets API**.
2. Configurá la pantalla de consentimiento OAuth (en modo *Testing*, agregá tu correo `matysanso98@gmail.com` como *Test user*).
3. En **Credentials / Clients**, creá un **OAuth 2.0 Client ID** de tipo **Web application**.
4. En **Authorized JavaScript origins**, agregá exactamente:
   ```text
   https://matiassanso.github.io
   ```
   *(No hace falta agregar redirect URIs ni client secret.)*
5. Copiá el **Client ID** (`...apps.googleusercontent.com`) y:
   - **Opción rápida (por dispositivo):** abrí la web, desplegá *Configuración de OAuth Client ID*, pegalo y guardalo.
   - **Opción fija (todos tus dispositivos):** editalo en [`js/config.js`](js/config.js) reemplazando `DEFAULT_GOOGLE_CLIENT_ID`.

## Instalar en el celular

- **Android (Chrome):** abrí la URL → menú `⋮` → *Agregar a pantalla principal*.
- **iPhone (Safari):** abrí la URL → *Compartir* → *Agregar a inicio*.
