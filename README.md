Carga de archivos de gran tamaño
Stack: Angular 21 · NestJS 11 · TypeScript · RxJS · Angular Material · Jest · Docker

El problema
La plataforma opera detrás de un gateway que corta cualquier petición HTTP que dure más de 10 segundos. Eso hace imposible subir un archivo de 1 GB en una sola request — a 10 Mbps estás hablando de unos 820 segundos para una sola transferencia.

La solución es dividir el archivo en chunk(fragmentos) pequeños y subir cada uno de forma independiente. Así cada request se mantiene bien por debajo del límite de 10s sin importar el tamaño total del archivo.

Arquitectura
┌──────────────────────────────────────────────────────────────┐
│                      Navegador (Angular)                     │
│                                                              │
│  UploadComponent → UploadService → UploadApiService          │
│                        ↑                                     │
│                    HashService (Web Crypto API)              │
└────────────────────────────────┬─────────────────────────────┘
                                 │ HTTP
                    ┌────────────▼────────────┐
                    │  Gateway  (límite 10s)   │
                    └────────────┬────────────┘
                                 │
┌────────────────────────────────▼─────────────────────────────┐
│                        Backend NestJS                        │
│                                                              │
│  UploadsController → UploadsService                          │
│                                                              │
│  POST   /uploads               ← crear sesión                │
│  PUT    /uploads/:id/chunks/:n ← subir un chunk              │
│  GET    /uploads/:id/status    ← soporte de reanudación      │
│  POST   /uploads/:id/complete  ← finalizar y verificar       │
│  DELETE /uploads/:id           ← cancelar                    │
│                                                              │
│  uploads/temp/:uploadId/   ← chunks temporales               │
│  uploads/final/            ← archivos ensamblados            │
└──────────────────────────────────────────────────────────────┘
Frontend y backend están completamente desacoplados — solo comparten el flujo HTTP. El frontend es una SPA Angular estática, El backend es un proceso NestJS independiente.

Por qué chunks de 8 MB
El límite del gateway es 10s. Asumiendo una conexión conservadora de 10 Mbps (1.25 MB/s), un chunk de 8 MB tarda unos 6.4 segundos en transferirse. Eso deja ~3.6s de margen para latencia y procesamiento en el servidor.

Para 1 GB: 1024 / 8 = 128 chunks. Con 4 subiendo en paralelo el tiempo total se reduce considerablemente.

El tamaño se puede revisar en frontend/src/app/upload/models/upload.models.ts como CHUNK_SIZE — fácil de ajustar si se necesita.

Por qué REST por chunk y no WebSocket o streaming
Evalué varias opciones:

Una sola request multipart — la más simple pero supera el límite de 10s de inmediato para cualquier archivo mayor a ~12 MB.
HTTP chunked transfer encoding — la conexión TCP subyacente se mantiene abierta durante toda la transferencia. El gateway la ve como una sola request larga y la corta.
WebSocket — no tiene retry por mensaje de forma nativa, el control de flujo es manual, y los cortes de conexión son más difíciles de manejar correctamente.
REST PUT por chunk — cada request es independiente. Si una falla, reintentás solo ese chunk. El gateway trata cada PUT como una request nueva. Es la opción que encaja mejor con la restricción.
Cada chunk va como application/octet-stream puro en el body, con un header X-Chunk-Hash que lleva el SHA-256 de ese fragmento específico.

Reanudación
Si se corta la conexión o el usuario cierra la pestaña, la carga puede continuar desde donde quedó.

Al crear una sesión, el cliente guarda esto en localStorage:

{
  "uploadId": "f47ac10b-...",
  "fileName": "video.mp4",
  "fileSize": 1073741824,
  "fileHash": "abc123...",
  "totalChunks": 128,
  "chunkSize": 8388608
}
La próxima vez que el usuario selecciona el mismo archivo (comparado por nombre + tamaño + SHA-256), el cliente llama a GET /uploads/:id/status, recibe la lista de chunks que el servidor ya tiene, y omite esos. Solo se re-suben los que faltan.

En el servidor, recibir el mismo chunk dos veces es seguro — el servicio lo detecta y lo ignora sin error.

Verificación de integridad
Dos niveles:

Por chunk — el backend recalcula el SHA-256 de cada chunk y lo rechaza si no coincide con el header X-Chunk-Hash. Detecta corrupción en tránsito.
Archivo completo — al crear la sesión el cliente envía el SHA-256 del archivo entero. Al ensamblar, el backend hace streaming de todos los chunks al archivo final mientras acumula un hash incremental. Si no coincide con el original, el archivo se elimina y se retorna un error.
El hash del lado del cliente usa la Web Crypto API nativa del navegador — sin dependencias extra, asíncrona, no bloquea el hilo principal.

Diagrama de secuencia,
Navegador                   Backend                  Disco
  │                            │                       │
  │── POST /uploads ──────────▶│                       │
  │   { fileName, fileSize,    │ crea sesión           │
  │     fileHash, totalChunks }│ mkdir temp/:id        │
  │◀── { uploadId } ───────────│                       │
  │                            │                       │
  │   [4 uploads en paralelo]  │                       │
  │── PUT /:id/chunks/0 ──────▶│ verifica hash chunk   │
  │   body: binario            │ escribe chunk_0 ─────▶│
  │   X-Chunk-Hash: sha256     │                       │
  │◀── { received: 1/128 } ────│                       │
  │                            │                       │
  │   ... (chunks 1–127) ...   │                       │
  │                            │                       │
  │── POST /:id/complete ─────▶│                       │
  │                            │ ensambla por streaming │
  │                            │ chunks → archivo ────▶│
  │                            │ verifica SHA-256 total│
  │                            │ elimina temp ────────▶│
  │◀── { fileName, hash } ─────│                       │
Cómo ejecutar localmente
Necesitás Node 22 y Angular CLI instalados.

Backend:

cd backend
npm install
npm run start:dev
El backend Corre en http://localhost:3000. Documentación puede encontrarla en la ruta http://localhost:3000/api/docs.

⚠️ Para levantar con Docker: el archivo docker-compose.yml está incluido en el repo del frontend (test-ibm-frontend). Para que funcione, hay que clonar ambos repos dentro de una misma carpeta, mover el docker-compose.yml a esa carpeta raíz (fuera de ambos repos) y ejecutar docker-compose up --build desde ahí. Si no se quiere usar Docker, cada repo se puede levantar por separado.

Frontend:

cd frontend
npm install
ng serve
Corre en http://localhost:4200. La URL del backend se configura en src/environments/environment.ts

Docker
docker-compose up --build
Frontend en el puerto 4200, backend en el 3000. Los archivos subidos van a un volumen Docker nombrado, así sobreviven a reinicios del contenedor.

Tests
cd backend
npm test
Se Realizo 15 tests unitarios que cubren los casos de error.