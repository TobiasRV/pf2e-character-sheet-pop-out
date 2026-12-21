# PF2e Character Sheet Pop Out

Permite mover las fichas de actores y objetos de Pathfinder 2e a otra ventana o a un segundo monitor. La ficha sigue conectada a la misma partida. La ventana principal debe permanecer abierta.

## Instalación

Preparado para Foundry VTT 14.369 y PF2e 8.7.1.

### Desde Foundry con una URL de manifiesto

1. En la pantalla de configuración del servidor, abrí **Módulos adicionales → Instalar módulo**.
2. Pegá este enlace en **URL del manifiesto** y pulsá **Instalar**.

   ```text
   https://github.com/TobiasRV/pf2e-character-sheet-pop-out/releases/latest/download/module.json
   ```

3. Entrá al mundo como GM y activá **PF2e Character Sheet Pop Out** en **Administrar módulos**. Los jugadores solo tienen que recargar la partida.

### Instalación manual

1. Descomprimí el [ZIP de la última versión](https://github.com/TobiasRV/pf2e-character-sheet-pop-out/releases/latest/download/pf2e-character-sheet-pop-out.zip) en una carpeta llamada `pf2e-character-sheet-pop-out` dentro de `Data/modules`. El archivo `module.json` debe quedar directamente dentro de esa carpeta. Para desarrollo también podés enlazar esa carpeta al directorio `module` del proyecto.
2. Reiniciá Foundry y entrá al mundo de PF2e como GM.
3. En **Administrar módulos**, activá **PF2e Character Sheet Pop Out** y guardá los cambios.

## Uso

Pulsá **Separar** (**Pop out**) en la barra superior de la ficha y elegí una de las dos opciones del menú. Para cancelarlo, pulsá Escape o hacé clic afuera.

- **Ventana normal** (**Pop out**) abre la ventana independiente de Foundry. Si el navegador la bloquea, permití las ventanas emergentes para el sitio.
- **Ventana flotante** (**Floating window**) mantiene la ficha encima de otras ventanas mediante Document Picture-in-Picture. Chrome puede mostrar el dominio y ajustar el tamaño inicial. Podés redimensionarla desde los bordes. Si abrís otra ficha flotante en la misma pestaña, el navegador cierra la anterior y la ficha vuelve al tablero.

La opción flotante requiere un navegador compatible, como Chrome o Edge de escritorio, y un contexto seguro (HTTPS o localhost). Si el navegador no ofrece la API, la opción aparece deshabilitada.

**Volver** (**Return**) o cerrar la ventana externa devuelve la ficha al tablero. La **X de la ficha** cierra la ficha.

El módulo mueve el formulario original a la ventana elegida. Conserva los permisos del usuario. Funciona con personajes, PNJ (incluida la ficha simple), familiares, peligros, botín, vehículos, grupos, reinos y ejércitos. También admite fichas de objetos como armas, hechizos y dotes. El panel rápido de ataques queda excluido. Algunos diálogos y mensajes de chat pueden aparecer en la ventana principal.

## Pruebas

Ejecutá `python test/smoke.py` desde el proyecto. Usa Chrome en modo headless, el gestor de ventanas y el script de ventana externa de la instalación local de Foundry, con fichas simuladas de personaje, PNJ y objeto. No inicia sesión en ningún mundo. Las variables `CHROME` y `FOUNDRY_SCRIPTS` permiten indicar el ejecutable y el directorio de scripts de Foundry.

Para validar la integración en una partida de prueba, separá una ficha, cambiá de pestaña, editá los PG y comprobá el cambio en el token. Hacé una tirada y verificá el chat. Modificá los PG desde el tablero y comprobá la actualización en la ficha separada. Probá **Volver**, el cierre de la ventana externa y el cierre desde la ficha.

## Distribución y actualizaciones

El servidor de Foundry necesita poder descargar el manifiesto y el ZIP sin iniciar sesión. No hace falta registrar el módulo en el catálogo de Foundry para instalarlo por URL.

### GitHub Releases

1. Subí el proyecto a un repositorio público de GitHub con GitHub Actions habilitado. Incluí el directorio `.github/workflows`.
2. Creá y subí una etiqueta que coincida con la versión de `module/module.json`. Para la primera versión, ejecutá `git tag v0.1.0` y `git push origin v0.1.0` sobre el commit que querés distribuir.
3. Cuando termine el flujo de publicación, compartí el enlace que aparece en las notas de la release. Su formato es `https://github.com/USUARIO/REPOSITORIO/releases/latest/download/module.json`.

Para actualizar, aumentá la versión en el manifiesto, guardá los cambios en un commit y subí la nueva etiqueta. Foundry consulta siempre el mismo manifiesto y descarga el ZIP de la versión correspondiente.

### Alojamiento propio

Ejecutá `python3 build.py --base-url https://ejemplo.com/modulos/pf2e/` reemplazando el ejemplo por tu directorio público. Subí primero el ZIP y después el `module.json` generados en `dist/` a ese directorio. Compartí la URL completa del manifiesto. En cada actualización aumentá la versión y reemplazá ambos archivos.

Para generar únicamente un paquete de instalación manual sin enlaces de actualización, ejecutá `python3 build.py`.
