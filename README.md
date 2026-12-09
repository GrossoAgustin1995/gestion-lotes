# Gestión de lotes

App para el celular (instalable desde el navegador) para cargar campos, lotes y labores con costos en dólares, y calcular el rendimiento de indiferencia, la ganancia estimada y los costos en kilos de grano.

- Funciona sin señal: los datos quedan en el teléfono y se sincronizan con Firebase (plan gratuito) cuando vuelve la conexión.
- Cada campo tiene una lista de correos con acceso; todos ven y cargan los mismos datos.
- Las reglas de seguridad de Firestore están en `firestore.rules`.

## Desarrollo

```
npm ci
./build.sh          # genera public/app.js y public/sw.js
cd public && python3 -m http.server 8765
```

Cada push a `main` publica la app en GitHub Pages (`.github/workflows/pages.yml`).
