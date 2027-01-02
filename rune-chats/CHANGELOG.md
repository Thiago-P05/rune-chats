# Cambios

## 1.2.0 - 2026-12-31

- Las imágenes y los archivos adjuntos llegan al modelo. Antes se enviaban en un campo que OpenCode ignora: el mensaje salía solo con el texto.
- `Ctrl+V` pega una imagen del portapapeles o archivos copiados en el Explorador.
- Un archivo de esta computadora se puede adjuntar en un chat de otro servidor.
- La imagen se ve en el cuadro antes de enviarla, con su nombre (`@pasted-image-1.png`) junto al texto, como en el chat principal.
- El mensaje enviado muestra sus imágenes y archivos.
- El botón de adjuntar permite elegir varios archivos.
- Permiso nuevo: `process`, para leer el portapapeles y los archivos que van a otro servidor (Windows).

## 1.1.1 - 2026-12-28

- La lista para elegir un chat junta los de todos los servidores conectados y dice de cuál es cada carpeta. Antes solo mostraba los del servidor del chat principal.
- Una columna usa el catálogo de modelos de su propio servidor.
- **Abrir al lado** y las columnas guardadas conservan el servidor de cada chat.
- **Abrir otra carpeta** abre la carpeta en esta computadora, aunque el chat principal esté en otro servidor.

## 1.1.0 - 2026-12-28

- Otros plugins pueden abrir un chat en una columna (contrato `rune-chats`: `open` y `width`). Lo usa Agentes.
- Un chat a la vista en una columna se marca como leído en su servidor.
- Con un panel lateral abierto, las columnas le dejan lugar a él y al chat principal.

## 1.0.0 - 2026-12-27

Primera versión como Rune Chats, a partir de rune-sidechat 0.5.1.

- Hasta tres chats al lado del principal, en columnas que se reparten el ancho y se apilan si no hay lugar.
- «Chat nuevo al lado» abre una sesión nueva y vacía con el proyecto, el agente y el modelo del chat actual.
- Se quitó la bifurcación de chats: menús, atajos, panel y código.
- Atajos nuevos: `Ctrl+Alt+J`, `Ctrl+Alt+K` y `Ctrl+Alt+H`.
