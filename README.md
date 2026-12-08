# Gemelo digital · Planta de transformación de madera

Gemelo digital de una fábrica de muebles de madera, **inspirada en la visita a FINSA** (no es una
réplica; **todos los datos son sintéticos** salvo la previsión del tiempo). Un servidor Node calcula
una única planta compartida y la sirven varias aplicaciones web; lo que se hace en una se ve al
instante en las demás. La especificación funcional completa está en [`ESPECIFICACION.md`](ESPECIFICACION.md).

## Qué hay

| Ruta | Aplicación | Para quién |
|---|---|---|
| `/` | Portada: elige la aplicación | Todos |
| `/3d/` | **Planta 3D** con modo edición y **vista VR para Meta Quest 3** | Sala de control, jefe de planta |
| `/admin/` | **Administración**: caja, pedidos, producción, compras, plantilla, robots, madera y humedad, mejoras de distribución, crisis y máquina del tiempo, trazabilidad, «Pregúntale a la planta», modo automático | Gerencia |
| `/app/` | **App móvil** del operario (PWA instalable, PDA del carretillero) | Cada trabajador |
| `/pasaporte/PL-…` | Pasaporte del producto (se abre con el QR del palé) | Cliente final |
| `/salud`, `/api/estado` | Salud del servidor y estado completo en JSON | Integraciones |

Lo que modela:

- **Proceso completo**: camión de troncos → patio (pino, haya, roble, nogal) → sierra → pila verde →
  secadero → cepilladora → CNC → lijado → ensamblaje con robots → barniz → paletizado → almacén → camión.
- **La madera está viva**: cada lote tiene origen, humedad, calidad y horas de vida; el aire (previsión
  real de Open-Meteo) la estropea si espera. El gemelo decide qué serrar primero (FEFO), cuándo regar
  el patio y qué pilas rescatar al almacén de secos con la carretilla.
- **Gemelo de los brazos robóticos**: temperatura, desgaste, vida útil restante y mantenimiento
  preventivo que aprueba el jefe de turno desde el móvil.
- **AGV y carretilla** con rutas A*, seguridad y registro de casi-choques; **modo automático** que
  coordina pedidos, compras, máquinas y plantilla; optimizador de distribución; crisis en directo;
  máquina del tiempo y futuros bifurcados; publicación MQTT con panel Node-RED.

## Cómo ejecutar cada parte

Requisitos: Node 22 o superior y npm. Docker es opcional.

```bash
npm install
npm run dev      # desarrollo: servidor + Vite en http://localhost:8080 (recarga en caliente)
npm run build    # compila las webs en dist/
npm start        # producción: sirve dist/ y el WebSocket en http://localhost:8080
```

Al arrancar, el servidor muestra la dirección en la red local para abrir la app móvil desde el
teléfono (`http://IP:8080/app/`). Sin servidor (`npm run dev:vite` o `?local` en la URL) la
simulación corre en el propio navegador.

Variables de entorno del servidor:

| Variable | Por defecto | Para qué |
|---|---|---|
| `PORT`, `HOST` | `8080`, `0.0.0.0` | Puerto y dirección de escucha |
| `DATA_DIR` | `./data` | Dónde se guarda `estado.json` (cada 30 s y al parar) |
| `WEATHER` | activado | `off`: clima sintético, no pide la previsión |
| `LAT`, `LON`, `PLACE` | Santiago de Compostela | Lugar de la previsión |
| `MQTT_URL` | vacío | `mqtt://host:1883` para publicar el gemelo |

### Usuarios

Gerencia: usuario **`digitaltwins`**, clave **`digitaltwins2026`** (entra en `/admin/` y en el modo
edición del visor). Los trabajadores se crean en **Administración → Plantilla → Nuevo usuario** y
entran en `/app/` con su usuario y clave. Mientras no haya nadie en un puesto, lo cubre personal
simulado para que la planta no se pare.

### Docker

```bash
docker compose up --build gemelo-digital     # solo la planta → http://localhost:8080
docker compose up --build                    # planta + túnel de Cloudflare
MQTT_URL=mqtt://mosquitto:1883 docker compose --profile mqtt up --build   # + Mosquitto y Node-RED
```

- El estado se guarda en el volumen `planta` y sobrevive a reinicios.
- El túnel publica la planta en `https://digital-twin.sockmanager.com` y necesita las credenciales
  del túnel en `cloudflared/` (no están en el repositorio). Sin ellas, arranca solo `gemelo-digital`.
- Con el perfil `mqtt`, el panel de Node-RED está en `http://localhost:1880/ui`.
- En Windows, `levantar-docker.bat` arranca Docker Desktop, levanta la planta y abre el navegador.

### Vista VR en Meta Quest 3

WebXR exige HTTPS (o `localhost`). Dos formas:

1. **Gafas solas**: en el navegador de las Quest abre la planta por HTTPS (por ejemplo, el túnel
   `https://digital-twin.sockmanager.com/3d/`) y pulsa **VR Quest**.
2. **Con el PC (Quest Link)**: con las gafas conectadas por Link, abre `http://localhost:8080/3d/` en
   Chrome del PC y pulsa **VR Quest**; renderiza la tarjeta gráfica del PC.

Controles:

| Mando | Qué hace |
|---|---|
| Derecho · joystick | Caminar y desplazarse a los lados |
| Derecho · gatillo / A | Saltar, o pulsar el botón de la tablet al que apuntas |
| Derecho · B | Mostrar u ocultar la ayuda de controles |
| Izquierdo · joystick | Adelante y atrás; girar a los lados |
| Izquierdo · gatillo | Seleccionar robots y AGV, o pulsar botones de la tablet |
| Izquierdo · X / Y | Teletransporte a la retícula del suelo / mostrar u ocultar la tablet |
| Cualquiera · agarre | Coger la tablet; al soltar queda flotando |

**Humedad al tocar la madera.** Acerca la mano (seguimiento de manos) o el mando a menos de 15 cm de
cualquier madera: troncos del patio, pila verde, pilas del secadero, almacén de secos, entrada de la
cepilladora o la pila que lleva un AGV o la carretilla. Salta una tarjeta con su **humedad** (en base
seca), especie, calidad y horas que aguanta, con el color del riesgo; la pieza se recuadra y el mando
vibra. Al apartar la mano desaparece a los pocos segundos.

**Calidad gráfica.** Al entrar en VR se ajusta solo: en las gafas solas, render al 130 % y sombras
nítidas de 2048 px alrededor del usuario; con un PC (Quest Link), render al 160 % y sombras de
4096 px. La foveación empieza desactivada (nitidez completa en los bordes) y solo sube si los
fotogramas no llegan a tiempo. Se puede forzar con `?xrq=alta`, `?xrq=media` o `?xrq=baja` en la URL.

## Pruebas y evidencias

```bash
npm test             # simulación: distribución, IK, hub, AGV, gemelo de brazos, modo automático,
                     # QR, flujo Node-RED, optimizador y gemelo de la madera (unos 27 min)
npm run test:mqtt    # cliente MQTT contra un Mosquitto real
```

Resultados de `npm test` sobre este código (8/12/2026):

| Prueba | Con gemelo | Sin gemelo |
|---|---|---|
| Gemelo de los brazos, 3 días (`twin-week-test.mjs 3`) | 0 paradas no programadas, 6 preventivos, 2.314 unidades, 142.455 € | 3 paradas (2 simultáneas), 2.357 unidades, 151.608 € |
| Modo automático, 2 días (`auto-test.mjs 2`) | Automático: 118.447 €, 81 pedidos enviados, 100 % a tiempo | Manual: 91.731 €, 79 pedidos, 4 ofertas caducadas |
| Gemelo de la madera, 2 días, semillas 1 y 2 (`wood-week-test.mjs 2 1,2`) | 0 pilas degradadas, 0 € perdidos por calidad, 31 pilas rescatadas, 3.427 unidades, 211.687 € | 6 degradadas, 636 € perdidos, 23 unidades de calidad B, 3.081 unidades, 159.357 € |

Lectura honesta: en 3 días el gemelo de los brazos evita todas las paradas no programadas, pero la caja
acaba más baja por los preventivos; su ventaja económica aparece en horizontes largos. El resto de
comprobaciones también pasa: el optimizador solo propone distribuciones válidas y mejores (7–9 %),
las bifurcaciones son deterministas, el QR se decodifica en 65 textos (87 de 87 comprobaciones) y el
flujo de Node-RED aplica las reglas de frescura.

## Nivel de madurez y datos sintéticos

- **Datos sintéticos.** Planta, lotes, precios y pedidos son inventados; el deterioro de la madera
  va unas 15 veces más rápido y el secado dura una hora en vez de días, para verlo en un día simulado.
  Lo único real es la previsión de Open-Meteo.
- **Nivel de madurez: modelo digital (nivel 2)** con un dato real del entorno. No llega a sombra
  digital (nivel 3) porque ningún dato de un activo real entra solo en el modelo. Para subir haría
  falta, como mínimo, una sonda de humedad por pila (la humedad que hoy enseña la mano en VR sería
  entonces medida), el nivel del silo, la posición real de AGV y carretillas y una conexión OPC UA
  con el PLC del secadero.

## Estructura

```
server/          servidor HTTP + WebSocket, persistencia, MQTT, pasaporte, hilo de trabajos pesados
shared/          lo comparten servidor, navegador y pruebas (configuración, distribución, rutas, IK,
                 robots, QR, clima, «Pregúntale a la planta»)
  sim/           simulación: mundo, logística, madera, gemelo de brazos, economía, plantilla, modo automático
src/viewer/      planta 3D (escena, HUD, modo edición) y xr/ (vista VR: WebXRManager, tablet,
                 etiquetas, WoodProbe = humedad al tocar la madera, XRQuality = calidad gráfica)
src/admin/       administración          src/app/   app móvil (PWA)
src/home/        portada                 src/net/   conexión WebSocket o simulación local
public/          modelos .glb de los robots, manifiesto y service worker de la app
scripts/         generación de los modelos de los robots (npm run models:robots)
tests/           pruebas de la simulación
nodered/, mosquitto/, cloudflared/   panel Node-RED, broker MQTT y túnel (perfiles de Docker)
.preview/        scripts de depuración del desarrollo
```
