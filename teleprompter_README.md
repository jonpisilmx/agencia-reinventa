# Teleprompter + Grabadora PiP

Aplicación web ligera en HTML, CSS y JavaScript puro para leer un guion en pantalla mientras te grabas con un recuadro flotante de cámara (*Picture-in-Picture*).

## Funciones incluidas
- Edición directa del guion en pantalla.
- Controles en tiempo real para **tamaño de letra**, **velocidad de desplazamiento** y **opacidad del fondo**.
- Inicio simultáneo de **cámara + grabación + desplazamiento del texto**.
- Recuadro flotante de cámara arrastrable y con opción de efecto espejo.
- Descarga automática del video grabado al detener la grabación (y reproductor con botón de descarga manual).

## Subir a GitHub Pages
1. Crea un repositorio nuevo en GitHub.
2. Sube `index.html`, `style.css` y `script.js` a la raíz del repositorio.
3. Ve a **Settings → Pages**, selecciona la rama principal (`main` o `master`) y guarda.
4. Abre la URL de GitHub Pages (`https://tu-usuario.github.io/nombre-del-repo/`).

> Nota: Los navegadores requieren **HTTPS** (como GitHub Pages o `localhost`) para dar permiso a la cámara y al micrófono. En móvil, el archivo descargado queda en **Descargas / Archivos** y desde ahí puedes guardarlo o moverlo a tu galería/carrete.
