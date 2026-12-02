# CV Lab · Visión por Computadora para IoT (`practica-5-1-cv-iot`)

Laboratorio web independiente, modular, responsivo y accesible para controlar mediante gestos de mano (**MediaPipe Tasks Vision + HTML5 + CSS3 + Bootstrap 5 + JavaScript ES6+ nativo**) la **Grúa RC IoT de 12 canales físicos** (`MOD-GRUA-12F`, Unidad `#1`), conectándose a la plataforma en producción sobre AWS (`https://grua-abraham.duckdns.org`).

> **Privacidad y ejecución local:** Todo el procesamiento de video y detección de 21 landmarks se ejecuta 100% localmente en el navegador del usuario. No se graban, almacenan ni transmiten imágenes o video a ningún servidor.

---

## 1. Arquitectura y flujo de seguridad

```text
Cámara Web (getUserMedia, solo video)
   └─▶ js/camera.js (sincroniza <video> ↔ <canvas>, libera tracks al cerrar)
          └─▶ js/hand-tracker.js (MediaPipe HandLandmarker v0.10.14, numHands=2, VIDEO)
                 └─▶ js/gesture-engine.js (FUNCIÓN PURA: 21 landmarks → gesto + métricas)
                        └─▶ js/command-controller.js (FSM determinista, 250/550/200 ms, arbitraje)
                               └─▶ js/app.js (createControlCommandAdapter)
                                      ├─▶ js/api-client.js (REST POST /api/vehiculos/1/movimiento)
                                      └─▶ js/ws-client.js  (WSS telemetría en tiempo real)
```

### Principios de diseño
- **Separación estricta:** `js/gesture-engine.js` es una función pura (cero DOM, cero red) y `js/command-controller.js` no tiene dependencias de DOM.
- **Inicio seguro:** El sistema arranca siempre en modo `LOCAL` y estado `DESARMADO`. No habilita `ARMADO` hasta contar con `API AWS` en línea, `WSS` conectado, sesión autenticada y catálogo real cargado.
- **Control por transición estable:** Prohibido enviar comandos por fotograma. Solo se envían transiciones estables confirmadas y nunca se duplican comandos idénticos consecutivos.
- **Desarme inmediato:** Ante cierre de cámara, pestaña oculta (`visibilitychange`), error HTTP/WSS, cambio de modo gestual (`2 manos ↔ 1 mano`) o `DETENER`, el controlador invalida respuestas tardías pendientes (`epoch`), intenta `12 · DETENER` si hay canal disponible y exige rearme manual.
- **Renderizado seguro:** `js/ui.js` usa **exclusivamente `textContent`** (cero `innerHTML`) para evitar XSS al mostrar eventos remotos o mensajes del servidor.
- **Distinción física real:** Un evento recibido por WSS confirma la difusión en el backend, **no** confirma movimiento físico del hardware ESP8266 (que puede estar desconectado).

---

## 2. Estructura de archivos

```text
practica-5-1-cv-iot/
├── index.html                        # Interfaz Bootstrap 5.3.3, accesible y responsiva
├── css/
│   └── styles.css                    # Estilos técnicos oscuros, visor <video>/<canvas>, consola
├── js/
│   ├── config.js                     # URLs AWS, versiones fijadas MediaPipe, umbrales (cero secretos)
│   ├── camera.js                     # WebRTC getUserMedia, ResizeObserver, liberación de tracks
│   ├── hand-tracker.js               # MediaPipe HandLandmarker + dibujo de 21 landmarks y conexiones
│   ├── gesture-engine.js             # Motor geométrico puro (Modo 2 manos y Modo 1 mano)
│   ├── command-controller.js         # Máquina de estados (DESARMADO/LOCAL/ARMADO/ENVIANDO/ERROR)
│   ├── api-client.js                 # Cliente REST Fetch + AbortController + X-Error-Code
│   ├── ws-client.js                  # Cliente WSS con backoff exponencial y filtro por vehículo
│   ├── ui.js                         # Renderizado DOM seguro (solo textContent) + leyenda + consola
│   └── app.js                        # Orquestador + createControlCommandAdapter para CONTROL
├── tests/
│   ├── gesture-engine.test.mjs       # Pruebas unitarias con landmarks sintéticos (node --test)
│   └── command-controller.test.mjs   # Pruebas de FSM, temporizadores y seguridad (node --test)
├── .gitignore
└── README.md
```

---

## 3. Versiones fijadas de dependencias

| Dependencia | Versión fijada | Origen CDN |
| :--- | :---: | :--- |
| **Bootstrap CSS / JS** | `5.3.3` | `cdn.jsdelivr.net/npm/bootstrap@5.3.3` |
| **`@mediapipe/tasks-vision`** | `0.10.14` | `cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs` |
| **MediaPipe WASM** | `0.10.14` | `cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm` |
| **Modelo `hand_landmarker.task`** | `float16/1` | `storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task` |

---

## 4. Tabla de gestos ↔ códigos reales (`MOD-GRUA-12F`) y umbrales

### A. Modo 2 manos (predeterminado, `numHands: 2`)

| Mano | Gesto | Cód. físico | Comando real (`MOD-GRUA-12F`) | Confirmación |
| :--- | :--- | :---: | :--- | :---: |
| **Ambas** | **Ambos puños cerrados** (`0` dedos en ambas manos) | **`12`** | **Detener** *(emergencia)* | **Inmediato** |
| **Izquierda** | ☝️ Solo índice arriba (`5 → 8`) | **`1`** | **Avanzar** | `250 ms` |
| **Izquierda** | 👇 Solo índice abajo (`5 → 8`) | **`2`** | **Retroceder** | `250 ms` |
| **Izquierda** | 👈 Solo índice izquierda (`5 → 8`) | **`4`** | **Girar izquierda** | `250 ms` |
| **Izquierda** | 👉 Solo índice derecha (`5 → 8`) | **`3`** | **Girar derecha** | `250 ms` |
| **Izquierda** | ↗️ Índice diagonal arriba-derecha | **`7`** | **Diagonal derecha** | `250 ms` |
| **Izquierda** | ↖️ Índice diagonal arriba-izquierda | **`8`** | **Diagonal izquierda** | `250 ms` |
| **Derecha** | ☝️ `1` dedo (solo índice, pulgar doblado) | **`5`** | **Alzar pala** | `250 ms` |
| **Derecha** | ✌️ `2` dedos (índice + medio) | **`6`** | **Bajar pala** | `250 ms` |
| **Derecha** | `3` dedos (índice + medio + anular) | **`3`** | **Girar derecha** | `250 ms` |
| **Derecha** | `4` dedos (sin pulgar) | **`4`** | **Girar izquierda** | `250 ms` |
| **Derecha** | 👌 Pinza (`dist(4,8)/dist(0,9) < 0.42`) + 3 dedos | **`9`** | **Luces** | `250 ms` |
| **Derecha** | 🤙 Shaka (pulgar + meñique) | **`10`** | **Sonido** | `250 ms` |
| **Derecha** | 👍 Pulgar arriba (`2 → 4`) | **`13`** | **Encender** *(restringido invitado)* | `550 ms` |
| **Derecha** | 👎 Pulgar abajo (`2 → 4`) | **`14`** | **Apagar** *(restringido invitado)* | `550 ms` |
| **Derecha** | 🤘 Rock (índice + meñique) | **`11`** | **Demo fábrica** *(restringido invitado)* | `550 ms` |

- **Arbitraje:** si mano izquierda y mano derecha solicitan comandos activos simultáneamente, se dispara **`12 · Detener`** inmediato hasta quedar una sola mano activa.

### B. Modo 1 mano (opcional en selector)

| Gesto | Cód. físico | Comando real (`MOD-GRUA-12F`) | Confirmación |
| :--- | :---: | :--- | :---: |
| ✊ Puño cerrado (`0` dedos) | **`12`** | **Detener** | **Inmediato** |
| ☝️👉👈👇 Solo índice señalando (`5 → 8`) | `1, 2, 3, 4, 7, 8` | Joystick direccional | `250 ms` |
| ✌️ `2` dedos | **`5`** | **Alzar pala** | `250 ms` |
| `3` dedos | **`6`** | **Bajar pala** | `250 ms` |
| `4` dedos (sin pulgar) | **`3`** | **Girar derecha** | `250 ms` |
| 🖐️ `5` dedos abiertos | **`4`** | **Girar izquierda** | `250 ms` |
| 👌 / 🤙 / 👍 / 👎 / 🤘 | `9, 10, 13, 14, 11` | Mismos auxiliares que en Modo 2 manos | `250 ms` / `550 ms` |

### C. Umbrales y temporizadores por defecto
- Confirmación estándar: **`250 ms`**
- Confirmación reforzada (códigos `11`, `13`, `14`): **`550 ms`**
- Pérdida de seguimiento o gesto ambiguo → `12 · DETENER`: **`200 ms`**
- Umbral de pinza `dist(4,8) / dist(0,9)`: **`0.42`** (histéresis `0.08`)
- Zona muerta de índice `length(5→8) / length(0→9)`: **`0.25`**
- Histéresis angular de sectores: **`6°`**

---

## 5. Instalación y ejecución local

No requiere paso de build ni `npm install` para ejecutar la app web (Node.js ≥ 20 solo se usa para correr las pruebas unitarias).

```bash
# Opción 1: Python
python -m http.server 5500

# Opción 2: Node serve
npx serve . -l 5500
```

Abre `http://localhost:5500` en Chrome/Edge (el navegador permite `getUserMedia` en `localhost` y en `https://`).

### Ejecutar pruebas y verificación sintáctica
```bash
node --check js/*.js
node --test tests/gesture-engine.test.mjs tests/command-controller.test.mjs
```

---

## 6. Prueba WSS en paralelo con Postman

Como el esquema `/openapi.json` de FastAPI no incluye rutas `@app.websocket`, la ruta WSS es configurable en el campo **Ruta WSS** de la interfaz (por defecto `/ws/dispositivo/{id_vehiculo}`), junto con el campo opcional **Token WSS**.

1. **Inicia sesión en la app web** (o solicita un JWT mediante `POST https://grua-abraham.duckdns.org/api/auth/login` en Postman con `{ "correo": "...", "password": "..." }`).
2. **Conecta Postman por WebSocket:**
   - Crea una pestaña **New → WebSocket** en Postman.
   - Usa la URL `wss://grua-abraham.duckdns.org/ws/dispositivo/1?token=<TOKEN_WSS>` (o la ruta WSS configurada en tu backend).
   - Haz clic en **Connect**.
3. **Conecta esta aplicación web:**
   - Inicia sesión en el panel **Autenticación real y canal WSS**, verifica que `API AWS`, `RDS` y `WSS` aparezcan en verde, inicia cámara y pulsa **Armar / Habilitar envío**.
4. **Prueba en paralelo:**
   - Realiza un gesto estable (por ejemplo ☝️ hacia arriba durante `250 ms`).
   - Observa en la tarjeta **3. Aceptación HTTP** la respuesta `201` de `POST /api/vehiculos/1/movimiento`.
   - Verifica simultáneamente en **Postman** y en la tarjeta **4. Último evento WSS recibido** la llegada del evento broadcast para `id_vehiculo: 1`.
   - Pulsa **DETENER (12)** o cierra ambos puños (`✊✊`) y confirma la recepción prioritaria de `12 · Detener`.

---

## 7. Despliegue en Vercel (sitio estático sin build)

1. Sube la carpeta `practica-5-1-cv-iot` a tu repositorio Git (o ejecuta `vercel` dentro de la carpeta).
2. En Vercel Project Settings:
   - **Framework Preset:** `Other`
   - **Build Command:** *(vacío / ninguno)*
   - **Output Directory:** `.`
3. Vercel servirá automáticamente `index.html` bajo `https://...` (requisito obligatorio para `getUserMedia`, `WSS` y ausencia de mixed content).
4. **CORS en producción:** verifica que la URL final asignada por Vercel esté autorizada en la lista `Access-Control-Allow-Origin` del backend FastAPI/Caddy en AWS (para pruebas locales, el backend ya autoriza `http://localhost:5500` y `http://127.0.0.1:5500`).

---

## 8. Checklist de seguridad

- [x] Sin secretos, contraseñas, JWT, claves AWS/RDS ni `DEVICE_WS_TOKEN` en el código fuente.
- [x] Tokens almacenados únicamente en memoria de la sesión (no en código ni en URLs permanentes).
- [x] Renderizado exclusivo con `textContent` (cero `innerHTML` / `outerHTML` / `insertAdjacentHTML`).
- [x] Todas las escrituras de control usan `POST /api/vehiculos/{id_vehiculo}/movimiento` con `id_comando` validado del catálogo real.
- [x] Respeto de comandos inactivos (`activo = 0`) y restricciones de `INVITADO` (`permitido_invitado = 0`).
- [x] Paro de emergencia `12 · DETENER` accesible por botón, teclado (`Espacio`/`Escape`), ambos puños, pérdida (`200 ms`), cambio de modo y `visibilitychange`.
- [x] Cero mixed content (todo sobre `https://` y `wss://`).

---

## 9. Guía de integración futura con `CONTROL` (`frontend_vehiculo_iot`)

Para integrar este módulo en `CONTROL` sin duplicar contratos REST/WSS ni lógica de seguridad:

1. **Módulos reutilizables directamente (copiar/importar sin cambios de contrato):**
   - `js/camera.js`
   - `js/hand-tracker.js`
   - `js/gesture-engine.js`
   - `js/command-controller.js`
   - La función `createControlCommandAdapter` de `js/app.js` (inyectándole el cliente REST existente de `CONTROL`).
2. **Selector exclusivo `Joystick táctil` vs `Control por Visión (CV)`:**
   - Al alternar de **Joystick → CV** o de **CV → Joystick**, la UI debe ejecutar obligatoriamente `controller.dispararParoEmergencia("CONTROL_SOURCE_SWITCH")` (emite `12 · DETENER`) antes de activar la nueva fuente de entrada.
   - Al salir de **CV → Joystick**, llamar además a `handTracker.stop()` y `camera.stop()` para liberar la cámara y desarmar el controlador.
3. **Reutilización del catálogo y sesión de `CONTROL`:**
   - Invoca `controller.setCatalogo(comandosVehiculo, usuario.rol)` y `controller.setCanalDisponible({ apiOnline, wsOnline, authenticated })` usando el estado ya gestionado por `CONTROL`, evitando peticiones duplicadas de login o catálogo.
