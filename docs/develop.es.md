# Desarrollo de LanceDB Studio

[English](develop.md) · [简体中文](develop.zh.md) · [日本語](develop.ja.md) · [Español](develop.es.md) · [Guía para agentes](../AGENTS.md)

Studio es una aplicación de fuentes de datos de solo lectura para Dory. Next.js genera las páginas estáticas de conjuntos de datos y versiones. El controlador de Node lee un directorio existente de LanceDB. Usa Node 24 y npm en un Mac con Apple Silicon o en Linux con glibc x64/arm64. En Linux instala también GNU binutils.

## Empezar con una base de datos de ejemplo

Hasta que las versiones fijadas se publiquen en npm, asigna a `KIT` la ruta del kit correspondiente ya descomprimido y guarda sus paquetes en la caché. Las demás dependencias pueden requerir acceso a Internet.

```sh
for file in "$KIT"/*.tgz; do npm cache add "$file"; done
```

Ejecuta estos comandos desde la raíz del proyecto.

```sh
npm ci --ignore-scripts
npm run setup:driver
npm --prefix frontend ci --ignore-scripts
npm run docs -- datasource --locale es
npm run preview -- --locale es
```

Al iniciar por primera vez, la CLI crea una base de datos de ejemplo en `.tmp/fixtures/A`. El controlador se ejecuta con los permisos del usuario en el sistema operativo. Usa solo código de confianza. Elige **products → Galería → Product 001 → Buscar registros similares**. Deberías ver diez registros con ID del 2 al 11 y dos versiones al elegir **products** en **Versiones**. Cada exportación estática correcta recarga la página. Mantén la terminal abierta y pulsa Ctrl+C al terminar.

Para depurar en un Mac con Apple Silicon, ejecuta `npm run dev -- --desktop` y aprueba el proyecto en Dory. Ejecuta `npm run doctor` si falla la conexión. Solo con autorización adicional, añade `--directory /ruta/absoluta` al comando de Desktop para leer una copia de prueba existente. Nunca envíes una ruta real a la interfaz.

## Trabajar con un agente

> Añade una etiqueta accesible cuando falte una imagen en Studio. Mantén el controlador en modo de solo lectura. Prueba ambos diseños, los dos temas y los cuatro idiomas con datos de ejemplo. Entrega una vista previa y un paquete local.

Lee [AGENTS.md](../AGENTS.md). Consulta la API local con `npm run --silent docs -- api.driver --locale es --json`. Para automatizar tareas, `npm run --silent preview -- --locale es --json` emite un evento JSON por línea. Mantén las direcciones locales en privado.

- Alinea `dory.manifest.json` con las capacidades que declara el controlador al conectarse. Consulta los métodos autorizados con `app.getContext()`. Lee registros con `data.scan` y llama a `searchSimilar` y `listVersions` mediante `driver.invoke`.
- Actualiza a la vez `frontend/app/strings.ts` y los títulos traducidos del manifiesto. Dory muestra el menú en modo Composed y Studio lo hace en modo Full. Abre Explorer mediante el SDK. Conserva las variables de tema, los datos originales y el estado de cada vista.

## Verificar y empaquetar

Detén la vista previa antes de compilar. La prueba de publicación usa una clave temporal, verifica ambos diseños y compara el resumen criptográfico de la base de datos antes y después de las lecturas.

```sh
npx --no-install playwright install --only-shell chromium
npm test && npm run check
npm run build && npm run typecheck && npm run test:ui
npm run test:release
npm run package
```

Usa el empaquetador nativo en la plataforma de destino. Entrega la ruta del paquete en `dist/local/<version>/composed/`, los resultados y el comando para reiniciar la vista previa. La firma de producción y la publicación requieren permisos adicionales. Consulta la [guía de publicación](../README.md#build-independent-releases).
