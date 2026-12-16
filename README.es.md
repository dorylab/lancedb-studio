# LanceDB Studio

[English](README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [Español](README.es.md) · [Agent](AGENTS.md)

Explora tablas locales de LanceDB en modo de solo lectura. Selecciona **products → Galería → Product 001 → Buscar registros similares**. La muestra contiene 123 filas, diez coincidencias con ID del 2 al 11, dos imágenes ausentes o dañadas y dos versiones. Abre Versiones o Explorer desde la barra lateral de Dory.

## Iniciar la muestra

Usa Node 24 y npm en Mac con Apple Silicon o Linux glibc x64/arm64. Antes de la publicación en npm, asigna a `KIT` la carpeta con los seis paquetes de la misma versión. La instalación inicial de otras dependencias puede requerir conexión.

```sh
for file in "$KIT"/*.tgz; do npm cache add "$file"; done
npm ci --ignore-scripts --prefer-offline
npm run setup:driver
npm run generate
npm run preview -- --locale es
```

La muestra se crea en `fixtures/data`. El controlador nativo usa los permisos de tu cuenta del sistema. Los directorios reales requieren autorización independiente. Ejecuta `npm run dev -- --desktop` y aprueba el proyecto en Dory. Para detenerlo, pulsa Ctrl+C.

## Desarrollo

La plantilla pública es blank-datasource. React está en `frontend/src`. El contrato Zod genera los tipos de cliente `@dory/generated`. Modifica los manejadores aislados de TypeScript en `backend/src/handlers` y el controlador en `driver/src`. Los componentes se actualizan al guardar. Si solo cambias el Backend, la página permanece abierta. Consulta la revisión en el Inspector.

```sh
npm run docs -- datasource --locale es
npm run docs -- api.driver --locale es
npm run doctor -- --locale es
```

Pide al Agent que mejore la accesibilidad de las imágenes ausentes, mantenga los cuatro idiomas y los temas, pruebe con la muestra y entregue la URL de vista previa y el paquete.

## Verificación y empaquetado

```sh
npm run typecheck
npm run lint
npm run format:check
npm test
npx --no-install playwright install --only-shell chromium
npm run test:e2e
npm run check
npm run build
npm run package
```

Compila en la plataforma de destino. En Linux necesitas GNU binutils para strip. App Kit selecciona el módulo nativo fijado en `driver/package.json` y genera `.dory/build` y `dist/*.doryapp`. La firma y la publicación requieren permisos separados.
