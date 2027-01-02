# Rune Chats

Varios chats a la vez en OpenCode Rune: el principal y hasta tres más al lado, cada uno con su propia sesión y su propio proyecto.

## Uso

| Atajo | Qué hace |
|---|---|
| `Ctrl+Alt+J` | Chat nuevo al lado: una sesión nueva y vacía, con el proyecto, el agente y el modelo del chat actual |
| `Ctrl+Alt+K` | Abrir al lado una sesión que ya existe |
| `Ctrl+Alt+H` | Ocultar o mostrar los chats de al lado |

- También se abre un chat nuevo con el **+** de la última columna, el **+** del panel lateral o el **+** del cuadro de mensaje.
- «Abrir al lado», en el menú de una sesión, la muestra en una columna, aunque sea de otro servidor.
- La sesión nueva se crea al enviar el primer mensaje.
- El ancho se reparte solo y se cambia arrastrando el borde de cada columna. Si no hay lugar, los chats se apilan.
- Cada columna puede ser de un servidor distinto: la lista junta los chats de todos los conectados.
- Para mandar imágenes o archivos (hasta 20 MB cada uno; 11 MB si los pegás como imagen o el chat es de otro servidor), pegalos con `Ctrl+V` o elegilos con el botón de adjuntar.
- Con un panel lateral abierto se le reserva lugar: los chats que no entran en otra columna se apilan.
- Un chat a la vista en una columna queda leído, igual que en el principal.
- [Agentes](https://github.com/Thiago-P05/rune-agentes) abre acá los chats que elegís en su mapa del costado.
- El menú **…** de cada columna permite cambiar de chat, intercambiarlo con el principal o abrirlo ahí.

## Instalación

1. Copiá la carpeta `rune-chats/` a `%APPDATA%\rune-opencode\plugins\rune-chats`.
2. En **Ajustes → Extensiones → Plugins**, activá **Rune Chats** y aceptá los permisos `server-write` y `process`.

`server-write` hace falta para crear sesiones, enviar mensajes, cambiar de agente o modelo, detener un turno y responder permisos y preguntas. El plugin habla solo con los servidores de OpenCode que ya usa la app. `process` lee, con un PowerShell oculto, la imagen del portapapeles al pegar y los archivos que mandás a un chat de otro servidor.

Requiere OpenCode Rune con contrato de plugins 1.22 o superior.

## Desarrollo

`node dev/check-package.mjs` comprueba que el paquete, el manifiesto y los archivos coincidan.

## Origen y licencia

Fork de [rune-sidechat](https://github.com/anak1n-twelf/rune-sidechat) 0.5.1, de Anak1n (TWELF Tech and Design). Licencia MIT; ver [LICENSE](LICENSE).
