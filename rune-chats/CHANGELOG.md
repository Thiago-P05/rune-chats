# Cambios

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
