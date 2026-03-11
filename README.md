### Pino Martin Vargas Marquez

# Code Flow Visualizer

Herramienta para analizar y visualizar flujo de codigo con soporte opcional de IA.

## Requisitos

- Node.js 18+
- npm
- (Opcional) Ollama si quieres enriquecimiento con IA local

## Inicio Rapido (Windows)

Puedes iniciar todo con un solo comando:

```powershell
powershell -ExecutionPolicy Bypass -File .\run-app.ps1
```

Si tienes PowerShell 7:

```powershell
pwsh -ExecutionPolicy Bypass -File .\run-app.ps1
```

Tambien puedes usar el launcher por lote:

```bat
run-app.bat
```

## Instalacion Manual

1. Instala dependencias:

```powershell
npm run install:all
```

1. Inicia backend y frontend juntos:

```powershell
npm run dev
```

1. Abre la aplicacion en:

```text
http://localhost:3000
```

## Uso

1. Haz clic en `Open Project`.
2. Ingresa la ruta absoluta del proyecto que quieres analizar.
3. El sistema escanea archivos, parsea funciones, construye IR y renderiza el grafo.
4. Selecciona nodos para ver el codigo y usa la barra lateral para buscar funciones.
5. Puedes colapsar/expandir el menu lateral izquierdo para ganar superficie de canvas.

## Lenguajes Soportados

- JavaScript (`.js`, `.jsx`)
- TypeScript (`.ts`, `.tsx`)
- Python (`.py`)
- Rust (`.rs`)
- PHP (`.php`)

### Soporte PHP Legado

Se anadieron mejoras para proyectos PHP antiguos:

- Escaneo de extensiones: `.php`, `.inc`, `.phtml`
- Normalizacion de `.inc` y `.phtml` para parsearse como PHP
- Deteccion de funciones compatible con patrones de PHP 5, por ejemplo:
  - `function nombre(...)`
  - `function &nombre(...)`
  - combinaciones con `public/private/protected/static/abstract/final`

## Edicion y Sincronizacion

- El panel derecho usa editor en vivo (CodeMirror).
- La sincronizacion editor -> grafo usa `POST /sync-code` con debounce de `500ms`.
- Incluye autocompletado local y autocompletado IA opcional (`Autocompletado IA`).
- Guardado por `POST /update-code` con soporte para:
  - refino con IA
  - backup automatico (`.mapper_backups`)
  - historial local (`.codeviz-history`)
  - rollback con `POST /rollback`

Endpoint de autocompletado:

- `POST /api/ai/completion`

### Fase 1: Sugerencias IA por Nodo

- Endpoint backend: `POST /api/ai/suggest`
- Desde el editor lateral puedes solicitar sugerencias para el nodo/linea seleccionada.
- Cada sugerencia permite:
  - `Vista previa`: genera diff con `dryRun` antes de aplicar.
  - `Aplicar` directo (opcional): aplica la sugerencia sin modal de diff, manteniendo validacion previa al guardado.
  - `Descartar`: elimina la sugerencia del panel.
- Las sugerencias se ordenan automaticamente por prioridad (impacto/riesgo).
- La aplicacion final del cambio reutiliza el flujo seguro de validacion antes de guardar.

### Fase 2: Simulacion de Flujo (Playback)

- Endpoint backend: `POST /api/simulate-flow`
- Controles en canvas: `Simular`, `Play/Pausa`, `Paso`, `Reset` y slider de velocidad.
- Controles de camara: `Seguir nodo` (auto-centrado) y slider de `Zoom` durante playback.
- Control de editor: `Seguir codigo` para activar/desactivar el auto-enfoque a la linea activa del nodo en cada paso.
- Las preferencias de simulacion (`Seguir nodo`, `Seguir codigo`, `Zoom`, `Velocidad`, `What-if`, `Modo` y `Prof. llamada`) se recuerdan automaticamente en el navegador.
- Incluye `Restaurar ajustes` para volver rapidamente a los valores por defecto de simulacion.
- La simulacion realiza un recorrido estatico determinista sobre el grafo actual.
- Se resalta:
  - nodo activo (cian)
  - camino visitado (naranja)
  - arista activa del siguiente salto
- Si hay nodo seleccionado, la simulacion inicia desde ese nodo; en caso contrario, inicia desde un nodo de entrada.
- Si seleccionas una funcion desde la barra lateral, la simulacion puede ejecutarse sobre esa funcion (scope por funcion).
- Incluye timeline clickeable para saltar manualmente a cualquier paso del recorrido.
- Incluye modo `What-if` para preferir ramas `true`, `false` o `control` durante la simulacion.
- Incluye selector de modo de flujo: `Local` (intra-funcion) o `Con llamadas` (interprocedural con entrada/salida de funciones).
- El modo `Con llamadas` usa una pila de llamadas y permite ajustar `Prof. llamada` para limitar la profundidad y evitar recorridos excesivos.
- Incluye modo `Traza real` para ejecutar tests y mapear eventos runtime al grafo.
- La UI indica claramente si la fuente fue `Runtime real` o `Fallback estatico` (cuando no hay eventos `CODEVIZ_TRACE`).
- Permite exportar la sesion de simulacion/timeline a JSON para compartirla.
- Timeline con filtros por texto, archivo y variable de estado.

#### Formato de eventos runtime (`CODEVIZ_TRACE`)

Para que la traza real mapee estado por paso, imprime lineas con este prefijo durante tus tests:

```text
CODEVIZ_TRACE:{"file":"src/app.js","line":42,"vars":{"id":123,"status":"ok"},"message":"antes de validar"}
```

- `file`: ruta del archivo fuente
- `line`: linea ejecutada
- `vars`: objeto con variables/estado
- `message`: texto libre opcional

##### Demo rapida en este repositorio

Para probar `Traza real` de inmediato con eventos reales:

1. Analiza este repo desde la raiz (`code-visualizer`).
2. En `Comando de traza real`, usa:

```text
npm --prefix backend run test:trace-demo
```

3. Pulsa `Traza real`.

El test `backend/tests/codevizTrace.demo.trace.js` emite varios eventos `CODEVIZ_TRACE` contra `backend/tests/traceTarget.js` para que el grafo pueda mapear pasos runtime.

## Validacion Antes de Guardar

El flujo de guardado sigue este orden:

1. Captura cambios de codigo/grafo.
2. Genera una version temporal.
3. Valida antes de persistir.

Si la validacion falla, no se sobreescribe el archivo original y se muestra el error en UI.

Validaciones disponibles:

- Rust: `cargo check`
- TypeScript/JavaScript: `tsc --noEmit`
- C#: `dotnet build`
- Python: `python -m py_compile`
- PHP: `php -l`

Nota: para validar cada lenguaje, el ejecutable correspondiente debe estar disponible en `PATH`.

## Configuracion

Archivo principal:

```text
config/config.json
```

Puedes ajustar:

- proveedor de IA
- modelo
- lenguajes habilitados
- tamano maximo de archivo
- directorios ignorados

## Scripts Principales

En la raiz del proyecto:

- `npm run install:all`: instala backend y frontend
- `npm run dev`: inicia backend + frontend con `concurrently`
- `npm run backend`: inicia solo backend
- `npm run frontend`: inicia solo frontend
- `npm --prefix backend test`: ejecuta pruebas backend

## Estructura General

- `backend/`: escaneo, parseo, IR, grafo, endpoints
- `frontend/`: UI React + Vite + React Flow
- `config/`: configuracion global
- `prompts/`: prompts para funciones de IA
