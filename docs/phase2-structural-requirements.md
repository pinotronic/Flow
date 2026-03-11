# Requerimientos: Edicion Estructural de Codigo via Nodos

## 1. Mapeo de Acciones del Grafo
- **Borrado de Nodo:** Disparar solicitud de eliminacion de bloque de codigo.
- **Re-conexion:** Modificar el flujo de control (cambiar destinos de `if/else` o `match arms`).
- **Agrupacion:** Crear "Sub-flows" que en el codigo se traduzcan como nuevas funciones o metodos.

## 2. Integracion con el Sistema de Archivos
- El backend debe detectar que lenguaje se esta editando (.rs, .cs, .ts) para aplicar las reglas sintacticas correctas.
- Implementar un "Dry Run": Mostrar el codigo resultante en un modal de comparacion (Diff) antes de sobreescribir el archivo real.

## 3. Manejo de Errores Logicos
- Si una conexion crea un ciclo infinito circular no intencionado, el sistema debe advertir antes de guardar.
- Validar tipos: Si conectas una salida de "String" a una entrada que espera "Integer" en C# o Rust, el enlace debe marcarse como invalido (Error de Tipado Visual).

## Prompt de Refactorizacion Estructural
"Actua como un motor de refactorizacion. Recibiras el codigo fuente original y una lista de cambios estructurales realizados en el grafo visual (Nodos eliminados, nuevas conexiones). Tu objetivo es reescribir el codigo para que refleje exactamente la nueva estructura del grafo, asegurando que la sintaxis sea valida para [LENGUAJE] y que no se pierda logica no relacionada."
