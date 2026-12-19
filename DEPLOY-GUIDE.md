# Despliegue

## Avisos de pedidos al local por WhatsApp

La aplicación envía una plantilla aprobada solamente al número del local al
crear un pedido nuevo. La confirmación del cliente sigue llegando por correo.
El chat y las rutas antiguas de envío y pruebas fueron retirados. Los enlaces
públicos para contactar al local permanecen disponibles.

Antes de publicar, confirma que las migraciones existentes
`migrations/20261206_prevent_duplicate_order_whatsapp.sql` y
`migrations/20261214_whatsapp_order_delivery_events.sql` estén aplicadas.
No vuelvas a ejecutarlas a ciegas ni elimines las tablas históricas.
Conserva también la protección de perfiles administrativos de
`migrations/20261214_protect_profile_admin_fields.sql`.

### Variables privadas de Vercel

Configúralas una por una en **Production**, sin espacios ni saltos de línea:

1. `WHATSAPP_PHONE_NUMBER_ID`: identificador numérico del número emisor de Meta,
   no el número de teléfono.
2. `WHATSAPP_ACCESS_TOKEN`: token de acceso del usuario de sistema autorizado
   para enviar mensajes con la aplicación y número correspondientes.
3. `WHATSAPP_LOCAL_NUMBER`: teléfono del local con código de país, solo
   dígitos, sin `+`. Debe ser el destinatario, no el número emisor. La
   aplicación añade `+` automáticamente al enviar el número a Meta.
4. `WHATSAPP_LOCAL_TEMPLATE`: nombre exacto de la plantilla aprobada para el
   local; la plantilla actual es `nuevo_pedido_local`.
5. `WHATSAPP_LOCAL_LANGUAGE`: idioma exacto de esa plantilla, actualmente
   `es_CL`.
6. `WHATSAPP_WEBHOOK_VERIFY_TOKEN`: valor secreto elegido para verificar el
   webhook; debe coincidir con el valor configurado en Meta.
7. `WHATSAPP_APP_SECRET`: App Secret de la misma aplicación de Meta.

No agregues estas variables a `NEXT_PUBLIC_*`, al repositorio ni a los logs.
Las antiguas `WHATSAPP_API_URL`, `WHATSAPP_TOKEN`,
`LOCAL_WHATSAPP_NUMBER`, `LOCAL_WHATSAPP_TEMPLATE`,
`WHATSAPP_TEMPLATE_LANG`, `WHATSAPP_NEW_WEBHOOK_VERIFY_TOKEN`,
`WHATSAPP_NEW_APP_SECRET` y `WHATSAPP_ERROR_DETAILS_LOGGING` ya no se usan
en esta implementación. Los cambios en Vercel requieren un nuevo despliegue.
Eliminar las variables antiguas antes de publicar la nueva versión impedirá
los avisos del código anterior en el siguiente despliegue.

La plantilla debe tener un encabezado fijo y ocho parámetros posicionales en
el cuerpo, en este orden: ID del pedido, nombre, teléfono, dirección, detalle
de productos, total, extras y observaciones. Debe estar aprobada en la cuenta
de Meta del emisor. El local debe haber aceptado recibir mensajes.

### Webhook

Después de publicar la nueva versión, configura en la aplicación de Meta:

- URL de devolución: `https://www.masushi.cl/api/webhooks/whatsapp`
- Token de verificación: el mismo valor de `WHATSAPP_WEBHOOK_VERIFY_TOKEN`.
- Suscripción del objeto WhatsApp Business Account: `messages`.

El endpoint valida la firma HMAC con el App Secret y guarda únicamente estados
correlacionados con pedidos, su identificador de mensaje y códigos de error.
No almacena mensajes entrantes ni el contenido de los pedidos.

La aceptación HTTP 200 de Meta no demuestra la entrega: comprueba `delivered`
o `read`. Los eventos pueden llegar fuera de orden. Para investigar, consulta
en privado `whatsapp_order_delivery_events` en Supabase o los errores en Vercel;
no compartas los identificadores, datos de clientes ni secretos públicamente.
No hay reintentos automáticos de envío: un fallo de red puede dejar un resultado
incierto y reintentar sin comprobarlo podría duplicar el mensaje.

Mientras no se confirme una entrega real, revisa los pedidos y avisa al local
por otro medio. Una prueba real puede generar cobros y no debe crear un pedido
ficticio ni enviarse sin autorización.

Referencias: [Mensajes de Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages),
[plantillas](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview) y
[estados del webhook](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status).

## Otras variables necesarias

No elimines las variables existentes de Supabase, autenticación, Mapbox o SMTP
al limpiar las de WhatsApp. La confirmación por correo usa `SMTP_HOST`,
`SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` y `FROM_EMAIL`. Las variables privadas
de Supabase incluyen `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`.
