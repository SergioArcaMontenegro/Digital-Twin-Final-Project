# Gemelo digital · Planta de transformación de madera

Gemelo digital **jugable y coherente** de una fábrica de muebles de madera. Un servidor
calcula una única planta compartida y la sirven tres aplicaciones. En `http://localhost:8080` una portada deja elegir a cuál entrar:

| Ruta | Aplicación | Para quién |
|---|---|---|
| `/` | **Portada**: elige App móvil, Administración o Planta 3D | Todos |
| `/3d/` | **Planta 3D**: visor del gemelo, con modo edición | Sala de control, jefe de planta |
| `/admin/` | **Administración**: caja, pedidos, producción, compras, plantilla, robots, madera y humedad, mejoras de distribución, crisis y máquina del tiempo, trazabilidad, «Pregúntale a la planta» | Gerencia (`digitaltwins` / `digitaltwins2026`) |
| `/pasaporte/PL-…` | **Pasaporte del producto**: se abre con el QR del palé | Cliente final, cualquiera en la red |
| `/app/` | **App móvil** del operario (PWA instalable) | Cada trabajador con su usuario y clave |

Lo que hace la gerencia en su app o un operario en el móvil se ve al instante en la planta
3D, y al revés. La especificación completa está en [`ESPECIFICACION.md`](ESPECIFICACION.md).

La planta está **inspirada en la visita a una fábrica gallega de transformación de madera
(FINSA)**; no es una réplica y todos los datos son sintéticos. Lo que la distingue de una
fábrica de brazos robóticos: **la madera está viva**. Cada lote tiene origen, humedad, calidad
y vida restante; el aire de Galicia (previsión real) la estropea si se queda quieta, y el gemelo
decide qué serrar y qué mover primero (FEFO), cuándo regar el patio y qué pilas rescatar al
almacén de secos, con un carretillero que recibe esas órdenes en su PDA.

## Arrancar

```bash
npm install
npm run dev        # desarrollo: servidor + Vite en http://localhost:8080 (recarga en caliente)
npm run build      # compila las tres webs en dist/
npm start          # producción: sirve dist/ y el WebSocket en http://localhost:8080
npm test           # pruebas: layout, IK, hub, AGV, gemelo de los brazos, QR, flujo Node-RED, optimizador, máquina del tiempo, madera
npm run test:mqtt  # cliente MQTT contra un Mosquitto real (necesita Docker y la imagen eclipse-mosquitto:2)
npm run models:robots   # regenera los .glb de los robots desde shared/robotSpecs.js
```

Al arrancar, el servidor muestra también la dirección en la red local para abrir la app
móvil desde el teléfono (`http://IP:8080/app/`). Sin servidor (por ejemplo `npm run dev:vite`
o añadiendo `?local` a la URL) la simulación corre en el propio navegador.

Variables del servidor: `PORT` (8080), `HOST` (0.0.0.0), `DATA_DIR` (./data),
`WEATHER=off` (no pide la previsión real y usa el clima sintético), `LAT`/`LON`/`PLACE`
(lugar de la previsión, Santiago de Compostela por defecto) y `MQTT_URL` (por ejemplo
`mqtt://127.0.0.1:1883`) para publicar el gemelo por MQTT.

### Docker

```bash
docker compose up --build      # → http://localhost:8080
# con MQTT y el panel Node-RED (perfil opcional):
MQTT_URL=mqtt://mosquitto:1883 docker compose --profile mqtt up --build   # panel en http://localhost:1880/ui
```

`Dockerfile` multietapa: compila con Node 22 (regenerando los modelos de los robots) y
ejecuta el servidor de simulación (`node server/index.mjs`, solo depende de `ws`). El estado
se guarda cada 30 s y al parar en el volumen `/data` (`estado.json`), así que sobrevive a
reinicios. Salud: `GET /salud`. Estado completo en JSON: `GET /api/estado`.

## Usuarios

Al empezar solo existe la cuenta de gerencia: usuario **`digitaltwins`**, clave
**`digitaltwins2026`**. Con ella se entra en `/admin/` y en el modo edición del visor.

Los trabajadores los creas tú en **Administración → Plantilla → Nuevo usuario**: nombre,
usuario, clave (4–32 caracteres), función, turno (M 6–14, T 14–22, N 22–6 o jornada
08–17) y zona. Desde la misma tabla cambias su turno o zona al momento, le pones otra
clave, lo das de baja o lo eliminas. Cada uno entra en la app móvil con su usuario y clave
y puede cambiar su clave en «Perfil».

Mientras no haya nadie en un puesto, lo cubre **personal simulado** (sin acceso a la app;
cobra su salario) para que la planta no se pare. Se desactiva en Plantilla o en Simulación:
entonces un puesto sin nadie de su función detiene su parte de la planta.

| Función | Qué ve y hace en su app |
|---|---|
| Jefe de turno | Producción del turno, puestos cubiertos, **aprueba la decisión del gemelo** |
| Aserrador | Patio de troncos **por vida restante**, camiones en camino, **da entrada a los camiones**, **riego del patio**, **inspección de lotes en cuarentena**, secadero |
| Cepillador | Pila seca, próximas órdenes |
| Mecanizado (CNC + lijado) | Lo procesado en su turno, robots de sus celdas |
| Montaje y acabado | Lo procesado en su turno, robots de ENS y BAR |
| Logística | Almacén, AGV, **confirma la salida de camiones** |
| Mantenimiento | Salud de los brazos, **ejecuta OT preventivas y correctivas** |
| Comercial | **Acepta o rechaza pedidos**, cartera, stock libre |
| Carretillero | **PDA**: qué pila mover primero (FEFO), **acepta el traslado** y la carretilla lo hace; aviso cuando un AGV se acerca |

Todos ven lo que han fabricado en su turno, los pedidos en curso y pueden avisar de
incidencias. Si nadie hace una tarea desde la app, el trabajador (real o simulado) de ese
turno la hace solo al cabo de unos minutos (desactivable en Administración → Simulación).

## La planta

```
camión de troncos → patio (4 especies) → pórtico de troncos → sierra de cinta → pórtico apilador
→ pila verde → AGV-A → secadero → AGV-B → cepilladora (CEP) → cinta: CNC → LIJ → ENS → BAR
→ paletizador (2 puestos) → AGV-C → almacén → AGV-D → camión → cliente
                                   ↘ carretilla (carretillero) → almacén de secos climatizado ↗
sierra → corteza y serrín → silo de biomasa → caldera del secadero (lo que sobra se vende)
```

**La madera cambia de forma:** tronco con corteza → tablas verdes → pila seca → tablas
cepilladas → tablero encolado → el CNC recorta las piezas (patas, asiento, respaldo,
tablero, baldas…) → se lijan pieza a pieza → los robots de ensamblaje **cogen cada pieza
y la colocan** hasta formar la silla, mesa o estantería → barniz del tono del pedido →
palé enfardado → camión. Los tablones no pasan por el CNC ni por el ensamblaje.

**Productos:** lote de tablones, silla, mesa y estantería en pino, haya, roble o nogal, con
acabado natural, miel, nogal, lacado blanco o negro. Cada orden de fabricación decide a qué
se destina la madera, el acabado y la ruta (LIJ y BAR son opcionales).

**Economía:** caja y libro de movimientos; mercado de la madera que cambia cada día;
compras de troncos con transporte y plazo; pedidos de clientes con fecha de entrega
(−25 % si llegan tarde); salarios por hora de turno; energía (más velocidad = más consumo);
mantenimiento preventivo (160 €) frente a averías (2 400 € y 4 h de reparación).

**Robots:** 9 brazos de 6 ejes en 4 celdas redundantes y un paletizador de 4 ejes. Las
trayectorias salen de la cinemática inversa (`shared/ik.js`) con las mismas cotas que los
modelos `.glb`, así que robot y pieza van sincronizados. Paquete de cables dinámico,
armario controlador con consola de programación, canaleta por el suelo, baliza de celda y
anillo de estado. La velocidad de cada robot (50–130 %) se elige en Administración y
afecta al ciclo, al calor y al desgaste.

**AGV:** rutas A* sobre la rejilla de la planta, entrada recta a los puntos de carga,
escáner de seguridad (se detienen si hay otro delante), replanificación si se bloquean,
pasillo del almacén exclusivo y supervisión de tráfico. Batería y carga en su base.

## Modo automático

Interruptor en **Administración → Modo automático** (también el botón «AUTO» del visor 3D).
Activado, la propia planta coordina todo y explica cada decisión en un registro:

| Área | Qué hace |
|---|---|
| Pedidos | Proyecta cuándo estaría listo cada pedido nuevo (stock libre, carga de la línea, madera) y lo acepta solo si llega a tiempo, no retrasa otros pedidos y deja margen. |
| Producción | Cada minuto reordena el plan: entrega más próxima, adelantando lo que ya tiene madera seca y agrupando especies si no hay riesgo de retraso. |
| Compras y recepciones | Calcula a qué hora estará seca cada tabla (camión → cola de descarga, única zona → sierra → secadero → cepilladora) y compra justo a tiempo, con colchón en el patio y aprovechando precios bajos; nunca por encima de la capacidad del patio. |
| Máquinas | Fija el takt según la carga y pone cada robot a la velocidad mínima que mantiene su celda dentro del takt (menos calor y desgaste); frena los calientes o desgastados; aprueba la decisión de turno del gemelo. |
| Logística | Las tareas de patio y muelle se hacen al momento; el camión sale antes si un pedido no llegaría a tiempo (nunca con un palé a medio cargar). |
| Plantilla y stock | Lleva a su puesto a quien esté fuera de él, equilibra turnos (si una función tiene a 2 en un turno y a nadie en otro) y fabrica para stock si la línea se va a quedar sin trabajo. |

Resultado de `tests/auto-test.mjs` (2 días, mismas condiciones): automático ≈ 127 500 € de
caja y 86 pedidos enviados, todos a tiempo; manual ≈ 89 000 € y 75 pedidos, con 4 ofertas
caducadas sin respuesta.

## La madera está viva (gemelo de la madera)

Todo está en `shared/sim/wood.js`, `shared/climate.js` y los enganches de `shared/sim/logistics.js`.

- **Lotes con origen.** Cada camión es un lote (`LT-…`) con especie, municipio, parcela,
  coordenadas y certificado (PEFC/FSC), fecha de tala y de entrada. Cada tronco que se sierra,
  cada pila y cada unidad fabricada sabe de qué lotes viene.
- **Humedad de equilibrio.** El aire se convierte en la humedad hacia la que tiende la madera
  con la ecuación de Hailwood-Horrobin (USDA *Wood Handbook*), en cuatro sitios: patio (fuera),
  cubierta sin calefacción a la salida del secadero, nave y almacén de secos (18 °C, 52 %).
- **Calidad y vida restante.** Los troncos se azulan más rápido con calor y humedad (pino el
  que más); las pilas secas al 10 % recuperan agua si esperan en un aire húmedo y se deforman.
  Con eso el gemelo calcula **cuántas horas le quedan** a cada lote y pila antes de bajar del
  70 % de calidad. Secar más rápido de lo que aguanta una especie (roble, nogal) agrieta la madera.
- **FEFO, no FIFO.** El pórtico sierra primero el lote que caduca antes, y si un lote está a punto
  de caducar lo sierra y lo seca aunque no haya pedido («serrar para proteger»). El AGV-B lleva a
  la cepilladora la pila seca con menos vida.
- **Riego del patio.** Con calor el gemelo propone al aserrador regar el montón (los troncos
  empapados no se azulan); con lluvia o frío propone apagarlo. Cuesta agua y bomba.
- **Carretilla y almacén de secos.** Si una pila seca de una especie sin pedidos se va a estropear
  esperando, el gemelo crea una tarea en la **PDA del carretillero** («Pila PI-12 de roble →
  almacén de secos, aguanta 9 h»). Al aceptarla, la carretilla `CAR-1` la lleva. Cuando la
  cepilladora vuelve a necesitar esa especie, el AGV-B la recoge del almacén de secos.
- **Tráfico mixto.** La carretilla comparte pasillos con los AGV. Los AGV tienen un campo de
  seguridad ampliado (5 m) cuando ven la carretilla, la PDA avisa si un AGV se acerca y cada
  **casi-choque** (menos de 1,9 m con los dos en marcha) queda registrado.
- **Calidad en euros.** Cada unidad sale con calidad A, B (−15 %) o C (−40 %) según la madera que
  consumió, y el precio de venta lo refleja.
- **Pasaporte del producto.** Cada palé enfardado tiene su pasaporte (`/pasaporte/PL-…`): lotes
  y parcelas de origen, horas de secado, humedad, calidad y CO₂ guardado y emitido. En
  Administración → Trazabilidad sale su **código QR** (generador propio, `shared/qr.js`) para
  abrirlo con el móvil.
- **Biomasa.** La corteza y el serrín de cada tronco van al silo; la caldera los quema para el
  secadero (ahorra su energía) y lo que sobra se vende.

## Clima real

El servidor pide cada hora a **Open-Meteo** (sin clave) la previsión de temperatura, humedad y
lluvia de las próximas 72 h para Santiago de Compostela, y la planta la reproduce hora a hora.
Sin conexión (o con `WEATHER=off`) usa un otoño gallego sintético. Lo único que sale de la planta
son las coordenadas.

## Mejoras de distribución

En Administración → Mejoras, el gemelo prueba cientos de distribuciones (recocido simulado,
`shared/layoutOpt.js`) y puntúa cada una con las rutas reales de los AGV sobre la planta (A*)
y la transferencia de la cinta. Solo propone distribuciones válidas, simplificadas a las zonas
que de verdad cuentan, con la ganancia en minutos de AGV por hora, y se aplican con un botón.

## Crisis en directo y máquina del tiempo

- **Crisis**: ola de humedad, ola de calor, avería del secadero, pedido urgente y plaga en un
  camión de troncos (cuarentena e inspección). El gemelo replanifica y las PDA reciben las tareas.
- **Volver atrás**: una foto completa de la planta cada hora (las últimas 24 h).
- **Bifurcar el futuro**: copia la planta de ahora y simula hasta 3 futuros a 12, 24 o 48 h en
  un hilo aparte (`server/jobs-worker.mjs`): tal como está, una crisis, sin gemelo, secado rápido,
  un segundo secadero, robots más rápidos o la distribución propuesta.

## Pregúntale a la planta

Responde en lenguaje natural con los datos del gemelo (`shared/ask.js`): qué madera mover
primero, cómo va el secadero, qué humedad hay, dónde está un AGV, qué robot está peor, pedidos
en riesgo, biomasa, caja, distribución, seguridad, origen de un palé. **Sin modelo de lenguaje
externo y sin internet**, y solo lee: no da órdenes a las máquinas.

## MQTT y Node-RED

Con `MQTT_URL` el servidor publica el gemelo cada 2 s en `fabrica/madera/#` (cliente MQTT 3.1.1
propio en `server/mqtt.mjs`, sin dependencias, con último testamento `estado = offline`):
`reloj`, `kpi`, `clima`, `lotes` (los 10 con menos vida), `secadero`, `agv/<id>`,
`carretilla/<id>`, `alarmas` y `crisis`. El flujo `nodered/flujo_gemelo.json` monta un panel
con las **cuatro reglas de frescura de la S12**: antigüedad admisible declarada, hora de cada
dato, «dato caducado» en gris y aviso de pérdida de conexión.

## Modo edición

En el visor, **Editar planta** (pide el usuario de gerencia): arrastra cualquier sección
(rejilla de 1 m), **R** gira 90°, flechas mueven (⇧ = 5 m). En vivo se reenruta la cinta
entre estaciones y se valida que todo esté dentro de la nave, sin solapes, que la cinta
pueda unir las estaciones y que los AGV lleguen a todos los puntos de carga. Al aplicar,
la planta se reorganiza sin parar: los AGV recalculan rutas y entregan lo que llevaban.

## Anticolisión

- **Vehículos** (AGV y carretilla): cada uno tiene su huella real en planta (rectángulo orientado + margen). Antes de avanzar o girar se comprueba que la nueva pose no pisa la de otro; si la pisaría, espera, replanifica rodeando a los aparcados o retrocede para dejar paso. Los carriles de entrada a cada puesto son de uno en uno y los AGV entran y salen de su cargador en recto.
- **Brazos de una misma celda**: el reposo está recogido sobre su pedestal y, cuando trabajan a la vez, cada tramo de su programa solo empieza si durante todo el tramo no toca a los demás (reserva por tiempo). La simulación usa el ciclo real con esas esperas. `scripts/arm-variants.mjs` elige, para cada producto y reparto, cómo dividir y ordenar las piezas para esperar lo mínimo (`shared/armVariants.json`).
- `tests/collision-test.mjs` lo comprueba: 0 solapes de vehículos en 8 h de planta y 0 contactos entre brazos en todas las combinaciones de celda, producto y brazos activos.

## Gemelo digital de los brazos

| Símbolo | En el código (`shared/sim/twin.js`) |
|---|---|
| S<sub>t</sub> estado | desgaste de reductora/servo, temperatura de bobinado |
| O<sub>t</sub> observaciones | corriente, temperatura medida, alarmas |
| U<sub>t</sub> control | velocidad (gerencia), reparto de carga, aceleración reducida, paradas |
| D<sub>t</sub> calibración | R<sub>th</sub> estimada, I²t |
| Q<sub>t</sub> previsión | vida útil restante (RUL), *what-if* de parar un brazo o reducir aceleración |

Térmico de primer orden y desgaste tipo Arrhenius (se duplica cada +10 °C, crece con el
ciclo y con v²). Quince minutos después de cada cambio de turno el gemelo propone un
mantenimiento preventivo por celda (si el resto puede asumir el trabajo sin pasar de
temperatura) o reducir la aceleración; el jefe de turno lo aprueba desde su móvil, el
técnico autoriza la parada en la HMI y el PLC reparte el trabajo.

## Evidencias

Todas salen de pruebas que se pueden repetir (`npm test`; la semana completa con
`node tests/twin-week-test.mjs` y `node tests/wood-week-test.mjs 3 1,2,3 humedad`).

**Gemelo de los brazos**, una semana simulada (`tests/twin-week-test.mjs`):

| | Paradas no programadas | Simultáneas | Preventivos | Unidades | Caja final |
|---|---|---|---|---|---|
| Con gemelo | 0 | 0 | 15 | 5.230 | 184.817 € |
| Sin gemelo | 8 | 4 | 0 | 5.205 | 172.850 € |

**Gemelo de la madera**: la misma planta con el gemelo de la madera encendido y apagado (FEFO, riego y
rescate de pilas); las crisis empiezan a las 30 h.

Suma de 3 semillas por escenario (`node tests/wood-week-test.mjs <días> 1,2,3 <crisis>`):

| Escenario | Gemelo de la madera | Madera degradada | Perdido por calidad | Unidades B / C | Pilas rescatadas | Unidades | Caja final |
|---|---|---|---|---|---|---|---|
| Ola de humedad, 3 días | Con | 0 | 0 € | 0 / 0 | 29 | 6.840 | 350.352 € |
| | Sin | 0 | 540 € | 25 / 0 | 0 | 6.934 | 337.375 € |
| Ola de calor, 3 días | Con | 0 | 0 € | 0 / 0 | 18 | 6.924 | 353.804 € |
| | Sin | 0 | 702 € | 62 / 0 | 0 | 6.934 | 337.212 € |
| Sin crisis, 5 días | Con | 0 | 641 € | 17 / 0 | 36 | 11.149 | 426.385 € |
| | Sin | 12 | 2.145 € | 20 / 12 | 0 | 11.654 | 416.057 € |

Lectura honesta: el gemelo de la madera evita casi todas las pérdidas por calidad y toda la madera
degradada, y la caja acaba algo más alta, pero a cambio se fabrican entre un 0,1 % y un 4 % menos
de unidades (los rescates y el riego ocupan recursos). La diferencia de caja varía mucho de una
semilla a otra, así que la conclusión sólida es la de calidad, no la de caja.

**Otras comprobaciones:** el optimizador solo propone distribuciones válidas y mejores que la
actual; dos bifurcaciones desde la misma foto dan exactamente el mismo resultado; volver a una
foto rehace la planta; el QR se decodifica con un lector independiente en 65 textos de las
versiones 1 a 10 (`tests/qr-test.mjs`); el cliente MQTT funciona contra un Mosquitto real,
incluidos el último testamento y la reconexión (`npm run test:mqtt`); el flujo de Node-RED
resuelve todas sus referencias y aplica las reglas de frescura (`tests/nodered-flow-test.mjs`,
sin ejecutar Node-RED).

## Nivel de madurez y datos sintéticos

- **Datos sintéticos.** La planta, los lotes, las parcelas, los precios y los pedidos son
  inventados. Las constantes de deterioro de la madera están comprimidas (unas 15 veces más
  rápidas que en la realidad) y el secado dura una hora en vez de días, para que los efectos se
  vean en un día simulado. Lo único real es la previsión del tiempo de Open-Meteo.
- **Nivel de madurez.** Frente a una fábrica real, el proyecto es un **modelo digital** (nivel 2)
  con un dato real del entorno: no llega a **sombra digital** (nivel 3) porque ningún dato de un
  activo real entra solo en el modelo. Dentro de la planta simulada el lazo sí está cerrado: el
  gemelo propone, una persona aprueba desde su app y el efecto se ve en la planta. Para subir de
  nivel con una planta de verdad harían falta, como mínimo, sondas de humedad por pila, el nivel
  del silo, la posición de AGV y carretillas por la red de la planta y una conexión OPC UA con el
  PLC del secadero.

## Estructura

```
server/index.mjs        servidor HTTP + WebSocket (/ws), persistencia, modo desarrollo con Vite
server/jobs-worker.mjs  hilo aparte para el optimizador y los futuros bifurcados
server/mqtt.mjs         cliente MQTT 3.1.1 sin dependencias (publicación QoS 0, testamento, reconexión)
server/passport.mjs     página pública del pasaporte del producto
shared/                 lo comparten servidor, navegador y pruebas
  config.js             especies, comportamiento de la madera, productos, funciones, turnos, costes
  climate.js            humedad de equilibrio (Hailwood-Horrobin), clima real o sintético
  layoutOpt.js          optimizador de la distribución (recocido simulado + rutas A*)
  ask.js                «Pregúntale a la planta» (solo lectura, sin IA externa)
  qr.js                 generador de códigos QR (nivel M, versiones 1-10)
  zones.js              secciones en coordenadas locales (máquinas, puertos de AGV, puestos)
  layout.js             colocación → cinta autoenrutada, rejilla de navegación, validación
  nav.js                A* con suavizado, alcanzabilidad
  timeline.js           trayectorias de los brazos y estado de cada pieza en el ciclo
  products.js           piezas de cada mueble (pose tumbada y montada), colores
  ik.js, robotSpecs.js  cinemática inversa y cotas de los robots
  sim/world.js          mundo: reloj, línea, acciones con permisos, instantáneas
  sim/{staff,economy,logistics,twin,hub}.js
  sim/wood.js           lotes, humedad, calidad, FEFO, riego, biomasa, crisis, pasaportes
  sim/jobs.js           optimizador y futuros bifurcados como generadores
  sim/mqttTopics.js     contrato de temas MQTT
src/net/client.js       conexión (WebSocket o simulación local) + store
src/viewer/             visor 3D (escena, robots, AGV, personas, HUD, modo edición)
src/admin/              aplicación de administración (WoodTabs.jsx: madera, mejoras, escenarios, trazabilidad, pregunta)
src/app/                app móvil (PWA: public/app/manifest.webmanifest y sw.js)
scripts/generate-robots.mjs   genera los .glb de los robots
nodered/                flujo del panel Node-RED y su Dockerfile
mosquitto/              configuración del broker del perfil mqtt
tests/                  pruebas de simulación
```
