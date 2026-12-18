# 🚀 Guía de Deployment - Masushi App

> **Actualización:** La confirmación del cliente se envía al correo de su cuenta mediante
> `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` y `FROM_EMAIL`. El local sigue
> recibiendo su aviso por WhatsApp mediante `LOCAL_WHATSAPP_NUMBER` y
> `LOCAL_WHATSAPP_TEMPLATE`. Las instrucciones de esta guía sobre enviar la plantilla
> `confirmacion_cliente` al cliente son históricas y ya no aplican. El envío del correo
> puede fallar sin cancelar el pedido; el cliente verá una advertencia en ese caso.
> Los pedidos ya no usan `INTERNAL_WHATSAPP_NUMBER`: configura `LOCAL_WHATSAPP_NUMBER`
> para que el local reciba una única notificación de WhatsApp por pedido nuevo.
> Las rutas de prueba de WhatsApp en `/api/test/` están deshabilitadas fuera de
> desarrollo. Incluso en desarrollo, usarlas puede generar cobros reales.
> Antes de publicar, verifica que las políticas y los permisos de `profiles` impidan
> que los clientes modifiquen `role` o `is_admin`: esos campos controlan el acceso
> a administración. La migración `migrations/20261214_protect_profile_admin_fields.sql`
> protege esos campos sin modificar perfiles existentes; revisa también que las cuentas
> que ya tienen acceso de administrador sean legítimas antes de aplicarla y publicar.
> Aplica también la migración `20261206_prevent_duplicate_order_whatsapp.sql` antes de
> desplegar la protección contra pedidos duplicados.

Esta guía te ayudará a subir los cambios al repositorio y configurar las variables de entorno en Vercel.

## Avisos de pedidos en administración

El sistema de avisos con sonido fue retirado. La variable
`ADMIN_ORDER_ALERTS_ENABLED` ya no tiene efecto y puede eliminarse de Vercel.
La migración aplicada anteriormente se conserva como historial; no elimina ni
modifica los datos existentes. Hasta confirmar la entrega por WhatsApp, revisa
los pedidos y avisa al local por otro medio.

## 📋 Checklist Pre-Deployment

### ✅ Archivos Modificados Recientemente:
- `src/pages/api/orders.ts` - Template de WhatsApp actualizado
- `src/pages/api/admin/test-whatsapp.ts` - Tests actualizados
- `src/pages/api/test/trigger-order-notification.ts` - Tests actualizados
- `src/pages/checkout.tsx` - Modal de confirmación mejorado
- `src/utils/estimateTimes.ts` - Sistema de tiempos de entrega
- `scripts/manage-users.sql` - Script de gestión de usuarios
- `scripts/delete-all-users.sql` - Script de limpieza masiva

---

## 🔐 Paso 1: Variables de Entorno en Vercel

Debes agregar estas variables de entorno en tu proyecto de Vercel:

### **1. Ir a Vercel Dashboard**
1. Abre [https://vercel.com](https://vercel.com)
2. Selecciona tu proyecto `MasushiApp`
3. Ve a **Settings** → **Environment Variables**

### **2. Agregar Variables (una por una)**

#### **Mapbox (Públicas)**
```
NEXT_PUBLIC_MAPBOX_TOKEN=YOUR_MAPBOX_TOKEN
```

#### **JWT Secret (Privada)**
```
JWT_SECRET=<JWT_SECRET>
```

#### **Supabase (Públicas)**
```
NEXT_PUBLIC_SUPABASE_URL=https://kvsygskfoclasrhgxpul.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
```

#### **Supabase (Privadas - Service Role)**
```
SUPABASE_URL=https://kvsygskfoclasrhgxpul.supabase.co
SUPABASE_SERVICE_ROLE_KEY=YOUR_SUPABASE_SERVICE_ROLE_KEY
```

#### **WhatsApp (Privadas)**
```
WHATSAPP_API_URL=https://graph.facebook.com/v27.0/<PHONE_NUMBER_ID>/messages
WHATSAPP_TOKEN=<WHATSAPP_TOKEN>
WHATSAPP_TEMPLATE_NAME=confirmacion_cliente
WHATSAPP_TEMPLATE_LANG=es_CL
WHATSAPP_TEMPLATE_HEADER_LINK=https://www.masushi.cl/images/FotoMensajeWsp.png
WHATSAPP_WEBHOOK_VERIFY_TOKEN=<WHATSAPP_WEBHOOK_VERIFY_TOKEN>
LOCAL_WHATSAPP_TEMPLATE=nuevo_pedido_local
LOCAL_WHATSAPP_NUMBER=<NUMERO_DEL_LOCAL>
```

La versión usada para enviar la define `WHATSAPP_API_URL`; la versión elegida
para el webhook en Meta es independiente. Meta retiró Graph API v16.0 y sus
llamadas pueden actualizarse automáticamente a otra versión. Antes de cambiar
la URL de producción, revisa la compatibilidad con la plantilla aprobada y el
webhook; cambiarla no demuestra que un mensaje se haya entregado. Consulta la
[guía de versiones de Meta](https://developers.facebook.com/docs/graph-api/guides/versioning).

### **⚠️ IMPORTANTE: Actualizar Template Name**
La variable más importante a cambiar:
```
WHATSAPP_TEMPLATE_NAME=confirmacion_cliente
```
(Ya no es `confirmacion_orden`, ahora es `confirmacion_cliente`)

### **3. Configurar Ambientes**
Para cada variable, selecciona los ambientes donde aplica:
- ✅ **Production** - Siempre
- ✅ **Preview** - Opcional (recomendado para testing)
- ✅ **Development** - Opcional (solo si usas `vercel dev`)

---

## 📤 Paso 2: Subir Cambios al Repositorio

### **Opción A: Desde la Terminal (Recomendado)**

```powershell
# 1. Ver qué archivos cambiaron
git status

# 2. Agregar todos los cambios
git add .

# 3. Crear commit con mensaje descriptivo
git commit -m "feat: actualizar template WhatsApp y mejorar modal de confirmación

- Cambiar template de confirmacion_orden a confirmacion_cliente
- Actualizar formato de mensaje con rango de tiempo estimado
- Mejorar diseño del modal de confirmación (fondo oscuro, colores verde/rojo)
- Agregar scripts de gestión de usuarios
- Actualizar validaciones de direcciones"

# 4. Subir al repositorio remoto
git push origin main
```

### **Opción B: Desde GitHub Desktop**

1. Abre **GitHub Desktop**
2. Verás todos los archivos modificados en el panel izquierdo
3. Revisa los cambios (panel derecho)
4. Escribe un mensaje de commit descriptivo
5. Click en **Commit to main**
6. Click en **Push origin**

---

## 📝 Paso 3: Actualizar Template en WhatsApp Business

**⚠️ CRÍTICO:** Debes crear/actualizar el template en WhatsApp Business Manager:

### **Ir a Meta Business Manager**
1. [https://business.facebook.com](https://business.facebook.com)
2. Selecciona tu cuenta de WhatsApp Business
3. Ve a **Message Templates**
4. Busca o crea template llamado: `confirmacion_cliente`

### **Template Body:**
```
¡Hola {{1}}! 

Tu pedido #{{2}} ha sido recibido exitosamente y ya está en preparación. 🍣

Hora estimada de entrega: {{3}} (el tiempo de espera puede variar según la demanda)
Dirección: {{4}}
```

### **Variables:**
1. `{{1}}` - Nombre del cliente
2. `{{2}}` - Número de pedido
3. `{{3}}` - Rango de hora (ej: "14:00 - 14:40")
4. `{{4}}` - Dirección

### **Configuración:**
- **Categoría**: UTILITY (o la que aplique)
- **Idioma**: Spanish (es_CL)
- **Header** (opcional): Imagen
  - URL: `https://www.masushi.cl/images/FotoMensajeWsp.png`

### **Enviar a Aprobación:**
1. Click en **Submit for Review**
2. Espera aprobación de WhatsApp (puede tardar 1-24 horas)
3. Una vez aprobado, el template estará activo

---

## 📡 Paso 4: Configurar Webhook de WhatsApp

### **¿Qué es el Webhook?**
El webhook permite que tu aplicación reciba notificaciones en tiempo real cuando:
- Un cliente envía un mensaje
- Un mensaje cambia de estado (enviado, entregado, leído)

El chat guarda los mensajes entrantes en `whatsapp_messages`. Para diagnosticar
los avisos de pedidos al local, aplica primero la migración aditiva
`migrations/20261214_whatsapp_order_delivery_events.sql` y luego despliega el
código. `whatsapp_order_delivery_events` guarda el identificador del pedido y
del mensaje, los estados y códigos de error de Meta, sin guardar campos de
teléfono ni el contenido. Los identificadores son datos operativos sensibles.
Solo se registran estados de mensajes enviados con el identificador
de correlación de pedidos; los pedidos anteriores no se pueden reconstruir.
El registro es accesible únicamente mediante el servicio o el editor SQL de
Supabase, no desde el chat. No envía ni reintenta mensajes.

Para consultar los eventos más recientes en el editor SQL de Supabase:

```sql
SELECT order_id, status, wa_id, error_codes, http_status,
       to_timestamp(provider_timestamp) AS fecha_meta, created_at
FROM public.whatsapp_order_delivery_events
ORDER BY created_at DESC
LIMIT 100;
```

La respuesta HTTP 200 solo confirma que Meta aceptó la solicitud. `delivered`
confirma la entrega; `read` también la implica. Los eventos pueden llegar fuera
de orden o no llegar si el webhook no está funcionando.

Para diagnosticar temporalmente fallos nuevos, configura en Vercel
`WHATSAPP_ERROR_DETAILS_LOGGING=true` y redespliega. Los detalles que Meta
proporcione aparecen en los logs privados de la ruta del webhook; se ocultan
patrones de teléfonos, correos, URL y credenciales, pero podrían permanecer
otros datos personales. No se guarda el evento completo ni se recuperan detalles
anteriores. Desactiva la variable y redespliega al terminar el diagnóstico.

Para registrar futuros avisos de restricciones de Meta, aplica primero
`migrations/20261216_whatsapp_account_events.sql` en Supabase, despliega este
código y solo entonces suscribe el campo `account_update` en Meta. La tabla es
privada para `service_role`; conserva el tipo de evento, cuenta, fecha de Meta y
datos estructurados de infracción, bloqueo y restricciones, sin el teléfono ni
el contenido íntegro recibido. No envía mensajes ni genera un historial de
eventos anteriores a la suscripción. Si no puede guardar el evento, el webhook
responde 503 para que Meta pueda reintentarlo.

Consulta los eventos desde el editor SQL de Supabase:

```sql
SELECT event, to_timestamp(provider_timestamp) AS fecha_meta,
       violation_type, ban_state, ban_date, restrictions, created_at
FROM public.whatsapp_account_events
ORDER BY created_at DESC
LIMIT 20;
```

Una tabla vacía no demuestra que la cuenta no tenga restricciones; revisa
también el Centro de ayuda empresarial de Meta. Este registro no resuelve
restricciones ni confirma que lleguen los mensajes al local.
Ante un error al guardar un mensaje entrante, el webhook devuelve un error para
que Meta pueda reintentar la entrega. Para validar las firmas, `WHATSAPP_APP_SECRET`
debe coincidir con el secreto de la aplicación de Meta; es distinto del token
de verificación del webhook.
El campo `from_number` se usa como clave de conversación y también puede
contener un identificador BSUID cuando WhatsApp no proporciona el teléfono.
Estas conversaciones se mantienen separadas del historial por teléfono.

### Preparar una segunda aplicación sin interrumpir la anterior

La ruta `/api/webhooks/whatsapp-new` valida exclusivamente el secreto de la
aplicación nueva en `WHATSAPP_NEW_APP_SECRET` y su token de verificación en
`WHATSAPP_NEW_WEBHOOK_VERIFY_TOKEN`. Configura ambas variables privadas en
Vercel y redespliega antes de verificar la URL en Meta. El token de verificación
es una cadena secreta elegida por el administrador, distinta del secreto de la
app y del token de acceso. No sustituyas las variables de la app anterior.
Ambas rutas guardan mensajes y diagnósticos en las mismas tablas existentes.
Publica la app nueva y suscribe `messages` y `account_update` para recibir
eventos de producción; confirma el funcionamiento antes de retirar la anterior.
Esto solo prepara la recepción: no cambia el número emisor ni el token de envío.

### **Configurar en Meta for Developers:**

1. **Ir a Meta for Developers**
   - [https://developers.facebook.com](https://developers.facebook.com)
   - Selecciona tu App de WhatsApp Business

2. **Ir a WhatsApp → Configuration**
   - En el menú lateral, click en **WhatsApp**
   - Click en **Configuration**

3. **Editar Webhook**
   - En la sección **Webhook**, click en **Edit**

4. **Configurar URL y Token:**

   **Callback URL:**
   ```
   https://www.masushi.cl/api/webhooks/whatsapp
   ```

   **Verify Token:**
   ```
   <WHATSAPP_WEBHOOK_VERIFY_TOKEN>
   ```
   ⚠️ Este token debe coincidir exactamente con `WHATSAPP_WEBHOOK_VERIFY_TOKEN` en Vercel

5. **Click en "Verify and Save"**
   - Meta enviará una petición GET a tu endpoint
   - Si todo está correcto, dirá "Success"

6. **Suscribirse a Eventos (Webhook Fields):**
   
   Suscríbete a **messages**, que incluye mensajes entrantes y eventos de estado.

7. **Guardar Cambios**

### **Verificar que Funciona:**

Puedes probar el webhook manualmente:

```powershell
# Test desde PowerShell (reemplaza TU_VERIFY_TOKEN)
Invoke-WebRequest -Uri "https://www.masushi.cl/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=<WHATSAPP_WEBHOOK_VERIFY_TOKEN>&hub.challenge=TEST123"
```

Debería devolver: `TEST123`

### **Troubleshooting Webhook:**

**Error: "Callback verification failed"**
- Verifica que `WHATSAPP_WEBHOOK_VERIFY_TOKEN` esté configurado en Vercel
- Verifica que la URL sea exactamente: `https://www.masushi.cl/api/webhooks/whatsapp`
- Verifica que el token coincida exactamente (case-sensitive)

**Error: "URL timed out"**
- Verifica que tu app esté deployed y funcionando
- Prueba abrir `https://www.masushi.cl` en el navegador

---

## 🧪 Paso 5: Testing Post-Deployment

### **1. Verificar Deployment en Vercel**
1. Ve a [https://vercel.com](https://vercel.com)
2. Verás el deployment en progreso
3. Espera a que diga "Ready" (2-5 minutos)
4. Click en **Visit** para abrir tu app

### **2. Verificar Variables de Entorno**
```powershell
# En tu terminal local, probar la API:
curl https://tu-app.vercel.app/api/status
```

### **3. Hacer un Pedido de Prueba (opcional)**
Un pedido real puede generar cobros por WhatsApp y correo. Hazlo solo con autorización.
1. Abre tu app en el navegador
2. Agrega productos al carrito
3. Ve a checkout
4. Completa la información
5. Haz un pedido de prueba
6. Verifica que llegue un WhatsApp al local y un correo a la cuenta del cliente, sin WhatsApp al cliente

### **4. Verificar el Modal de Confirmación**
- Debe aparecer en fondo oscuro
- Círculo verde con check
- Si el correo fue aceptado para envío, indica que se envió la confirmación al correo
- Si falló o no se conoce su estado, avisa que no se pudo confirmar su envío
- Incluye un botón de contacto por WhatsApp y un botón "Entendido"

---

## 🔍 Troubleshooting

### **Error: Template no encontrado**
```json
{
  "error": {
    "message": "(#132001) Template name does not exist in the translation"
  }
}
```

**Solución:**
1. Verifica que el template configurado en `LOCAL_WHATSAPP_TEMPLATE` esté **aprobado** en WhatsApp Business
2. Verifica `LOCAL_WHATSAPP_TEMPLATE` y `LOCAL_WHATSAPP_NUMBER` en Vercel
3. Re-deploy después de actualizar variables

### **Error: Variables de entorno no funcionan**
**Solución:**
1. Ve a Vercel → Settings → Environment Variables
2. Verifica que todas estén configuradas
3. **Importante:** Después de agregar/modificar variables, debes hacer **Redeploy**
4. Ve a Deployments → Click en el último → Three dots → Redeploy

### **El modal se ve mal**
**Solución:**
1. Limpia caché del navegador (Ctrl + Shift + R)
2. Verifica que el deployment haya terminado correctamente

---

## 📋 Checklist Final

Antes de considerar el deployment completo, verifica:

- [ ] ✅ Todas las variables de entorno agregadas en Vercel
- [ ] ✅ Template `confirmacion_cliente` creado y **aprobado** en WhatsApp Business
- [ ] ✅ Código subido al repositorio (git push)
- [ ] ✅ Deployment completado en Vercel (status: Ready)
- [ ] ✅ Pedido de prueba realizado exitosamente
- [ ] ✅ Mensaje de WhatsApp recibido con nuevo formato
- [ ] ✅ Modal de confirmación funciona correctamente

---

## 🎯 Comandos Rápidos

### **Ver cambios sin commitear:**
```powershell
git status
git diff
```

### **Subir cambios:**
```powershell
git add .
git commit -m "tu mensaje"
git push origin main
```

### **Ver último commit:**
```powershell
git log -1
```

### **Verificar variables locales:**
```powershell
cat .env.local | Select-String "WHATSAPP_TEMPLATE_NAME"
```

---

## 📚 Referencias

- [Vercel Environment Variables](https://vercel.com/docs/concepts/projects/environment-variables)
- [WhatsApp Business Templates](https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates)
- [Git Basics](https://git-scm.com/book/en/v2/Getting-Started-Git-Basics)

---

**🎉 ¡Listo! Una vez completados todos los pasos, tu aplicación estará actualizada y funcionando en producción.**
