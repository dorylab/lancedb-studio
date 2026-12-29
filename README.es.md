# LanceDB Studio

[English](README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [Español](README.es.md) · [Agent](AGENTS.md)

LanceDB Studio 1.5.0 ofrece una interfaz de solo lectura en Dory. Parte de una imagen mal etiquetada, busca ejemplos de entrenamiento similares y compara los resultados del índice con una búsqueda exacta. Guarda los ejemplos que quieras revisar. La muestra funciona sin credenciales de modelos.

En una versión compatible de Dory, Work puede añadir, actualizar o eliminar una fila por operación en tablas locales existentes con autorización de escritura. En el modo de confirmación, revisa los parámetros antes de aprobar. Usa la última versión de la tabla e incluye todos los campos al insertar. Antes de actualizar o eliminar una fila, consulta `query` y usa el `id` interno que devuelve esa versión. Vuelve a consultar la última versión tras cada cambio. El límite por solicitud es de 16 KiB. El almacenamiento de objetos y las tablas con generación automática de vectores siguen siendo de solo lectura.

[Tabla](assets/studio-table.png) · [Galería](assets/studio-gallery.png) · [Comparar búsquedas](assets/studio-similar.png) · [Vectores](assets/studio-embeddings.png) · [SQL](assets/studio-sql.png) · [Guardar consulta](assets/studio-sql-save.png) · [Historial de versiones](assets/studio-history.png) · [Filtros](assets/studio-filter.png) · [Modo oscuro](assets/studio-filter-dark.png) · [Explorador](assets/studio-explorer.png) · [Diferencias entre versiones](assets/studio-versions.png)

## Analizar datos en Work

A partir de Dory 0.45.0, Chart y Report pueden reutilizar instantáneas. Las conexiones locales y de almacenamiento de objetos admiten estos métodos de solo lectura.

- `workCount` cuenta las filas que cumplen las condiciones en el origen. Usa `workQuery` para leer columnas escalares. Por ejemplo, `{"table":"products","columns":["id","name"],"pageSize":50}` lee las 123 filas de muestra de la misma versión. Puedes pasar `filter` con `[{"column":"id","op":"lte","value":"120"}]`. Las consultas repetibles sobre la versión más reciente admiten actualización manual.
- `workSearch` admite `vector`, `fts` e `hybrid`. Indica `topK` en la herramienta y en sus argumentos. La búsqueda de texto requiere un índice de texto completo. Para usar `rowId` como referencia, especifica su `version`. El tamaño de la respuesta puede reducir el máximo de 200 resultados. Las búsquedas y las consultas con versión explícita conservan instantáneas fijas.
- Knowledge lee las definiciones de campos mediante `describeMetadata`. La comprobación de cambios conserva el Markdown original.

## Iniciar la demostración sin conexión

Usa Node 24 y npm en macOS con Apple Silicon o Linux glibc x64/arm64. El SDK y App Kit compatibles se incluyen en `vendor/`.

```sh
npm ci --ignore-scripts --prefer-offline
npm run setup:driver
npm run generate
npm run demo:preview -- --locale es
```

La vista previa usa un proyecto temporal con una copia de `fixtures/demo/data`. Si la carpeta no existe, se genera una muestra en el proyecto temporal. Ejecuta `npm run demo` una sola vez para preparar una copia reutilizable. Pulsa Ctrl+C para salir. El controlador nativo tiene los permisos de tu cuenta del sistema. Los directorios reales y los servicios externos requieren autorización independiente.

## Investigar una etiqueta incorrecta

1. Abre **Conjuntos de datos → images → Galería**. De las 5000 figuras generadas, el círculo ámbar con `id = 1` tiene la etiqueta `Square`. Ábrelo, elige `image_embedding` y pulsa **Buscar registros similares**.
2. La imagen original pertenece al conjunto de evaluación. Después de elegirla, añade `split = train` en **Búsqueda**. Busca los 20 vecinos más próximos con la distancia coseno y compara con la búsqueda exacta. Examina las omisiones, los cambios de posición y el plan de ejecución. También puedes copiar la consulta del SDK de JavaScript. El análisis de ejecución opcional repite la búsqueda.
3. Busca `amber` en el índice de texto completo de `caption`. La búsqueda híbrida combina las clasificaciones de texto y vectores mediante RRF. Los vectores de imagen se calculan a partir de los colores de los píxeles. `text_embedding` utiliza hashes de palabras.
4. En **Versiones**, compara la versión actual con `baseline` (4900 filas sin índices) y `indexed` (antes de añadir otras 100 filas). Al repetir la consulta en otra versión se reutiliza el vector de origen. Los identificadores internos dependen de la versión, por lo que el registro original puede aparecer en los resultados.
5. Examina el esquema, la cobertura de los índices y las estadísticas. Usa PCA o UMAP para explorar una proyección en 2D o 3D. Selecciona puntos y guarda un conjunto para revisar. Exporta la versión y los identificadores en JSON o las columnas escalares elegidas en CSV o JSONL.

## Experimentos de búsqueda

[Comparar resultados](assets/playground.png) · [Dory Desktop](assets/playground-desktop.png) · [Autorización de campos](assets/playground-consent.png) · [Búsqueda semántica en la web](assets/playground-web.png)

En **Conjuntos de datos → images → Búsqueda** selecciona `text_embedding` y escribe `amber triangle`. La vista previa utiliza el mismo hash de palabras de 64 dimensiones. Confirma que el modelo coincide, añade un grupo B con búsqueda híbrida y reordenación sobre `caption` y ejecuta los grupos.

Compara hasta cuatro grupos. La reordenación admite hasta 200 candidatos y 8 campos, con 4 KiB por documento y 512 KiB en total. Califica todos los resultados para ver Precision y nDCG. Guarda la configuración, las valoraciones y las métricas. El texto de consulta es opcional. Ejecuta manualmente al volver a abrir el experimento. Las valoraciones pertenecen a una consulta y versión.

En Dory 0.40.1 o posterior con funciones de IA, configura modelos de embeddings compatibles con OpenAI y de reordenación compatibles con Cohere o Jina. Revisa el permiso al primer uso. Puedes revocarlo en el centro de aplicaciones.

Para una prueba local ejecuta `npm run retrieval` y `npm run retrieval:server`. Conecta `fixtures/retrieval/data` y configura un proveedor compatible con OpenAI en `http://127.0.0.1:8787/v1` sin clave. Usa `crc32-words-64` en `words.vector` o `apple-sentence-en-v1` en `sentences.vector` con la frase precalculada `Photographing stars at night`. Para la reordenación usa `term-overlap` sobre `body`.

## Funciones del host y límites

La versión actualizada de Dory abre la conexión en la **Consola SQL** si está disponible. En caso contrario, abre **Conjuntos de datos**. La barra lateral muestra las vistas autorizadas **Consola SQL** y **Explorador** antes de **Conjuntos de datos** y **Versiones**. Elige la v1 de `images` y pulsa **Abrir en la consola SQL** en la barra de herramientas. Ejecuta `SELECT count(*) FROM images` para ver 4900 filas. Cambia a la v4 en la consola y repite la consulta para ver 5000.

Usa **+** en el árbol para incluir hasta cuatro tablas y elige una versión de cada una. Con ⌘S o Ctrl+S guardas el SQL y las versiones en tus consultas. En una conexión instalada, con los permisos necesarios, puedes compartir la consulta en la base de conocimiento. Al abrirla desde la lista de consultas se recuperan las mismas versiones. Las sesiones de desarrollo solo guardan consultas personales en local.

Abre una conexión instalada en Dory para ejecutar y guardar SQL. La vista previa sin la consola de Dory permite explorar y buscar datos. Las consultas guardadas en el editor anterior no se migran automáticamente.

El Kit incluido admite la exploración y la búsqueda. SQL, las descargas directas y la reproducción de audio y vídeo requieren un host compatible. Para probar estas funciones, instala las dependencias del Kit actualizado y especifica la ruta absoluta de su CLI.

```sh
DORY_APP_CLI=/path/to/upgraded/app-kit/src/cli.mjs npm run demo:preview -- --locale es
```

- DuckDB ejecuta una única consulta de solo lectura SELECT o WITH sobre las columnas escalares de las versiones elegidas. Admite hasta 200 000 filas y 64 MiB de entrada y muestra hasta 1000 filas. Si el host no permite descargas, puedes previsualizar el contenido.
- Busca desde una fila existente o pega un vector. El máximo es de 200 resultados. La búsqueda de texto completo requiere un índice previo. Se pueden proyectar hasta 20 000 filas con un máximo total de 24 millones de componentes.
- Las miniaturas JPEG y PNG se generan bajo demanda para imágenes compatibles de hasta 8 MB y 8 megapíxeles. Las imágenes originales, el audio y el vídeo tienen un límite de 3 MB por vista previa y dependen de los códecs del navegador. El visor no accede a URI de blobs externos.
- Una selección puede contener hasta 5000 identificadores. Cada usuario puede guardar hasta 24 consultas o selecciones por conexión, con 144 KiB por elemento. Cada respuesta o exportación debe caber en 4 MiB, incluido el protocolo. La vista previa usa almacenamiento temporal.
- El acceso a S3, MinIO, Agent y MCP depende de la configuración y los permisos del host Dory. Gestiona las credenciales en el host. La demostración solo utiliza muestras locales.

## Desarrollo y pruebas

En `driver/src`, `defineDriver` lee las capacidades de `dory.manifest.json`, gestiona las conexiones y valida las solicitudes. El controlador ejecuta las operaciones de base de datos. Dory gestiona la aprobación y la verificación mediante una nueva lectura en Work.

La vista previa normal genera `fixtures/data` con 123 productos, dos imágenes ausentes o dañadas y dos versiones. **products → Galería → Product 001 → Buscar registros similares** devuelve los ID del 2 al 11. Detén la vista previa antes de ejecutar los comandos de documentación y diagnóstico.

```sh
npm run preview -- --locale es
npm run docs -- datasource --locale es
npm run docs -- api.driver --locale es
npm run doctor -- --locale es
```

React está en `frontend/src`, los manejadores aislados de TypeScript en `backend/src/handlers` y el controlador nativo en `driver/src`. Tras modificar `shared/contract.ts` ejecuta `npm run generate` para actualizar `@dory/generated`. Para conectar Dory Desktop, ejecuta `npm run dev -- --desktop` y aprueba el proyecto. Consulta la revisión activa en el Inspector.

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

Para instalar en local, ejecuta `npm run package:local` y selecciona el paquete sin firmar `local.lancedb-studio` de `dist/local`. Su controlador es `local-lancedb`. El paquete original `dory.lancedb-studio` permanece en `dist`.

Compila en la plataforma de destino. En Linux necesitas GNU binutils para `strip`. App Kit selecciona el módulo nativo de la versión fijada y genera `.dory/build` y `dist/*.doryapp`. La firma y la publicación requieren permisos separados.

Las [pruebas de rendimiento](docs/benchmarks.md) incluyen dos mediciones locales con 100 000 vectores de 768 dimensiones y un millón de filas escalares. Ejecuta `node scripts/benchmark.mjs` para repetirlas. Los tiempos no incluyen la interfaz ni la latencia de red.

Con el Kit actualizado, las pruebas de navegador también verifican una consulta entre tablas y la descarga de JSONL.

```sh
DORY_APP_CLI=/path/to/upgraded/app-kit/src/cli.mjs npm run test:e2e
```
