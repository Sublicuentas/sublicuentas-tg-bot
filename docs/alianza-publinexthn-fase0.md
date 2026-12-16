# Publinexthn — fase 0 de implementación (sin deploy)

## Estado
Borrador técnico. Esta rama NO crea usuarios reales, NO migra clientes y NO modifica Firestore,
Control Maestro, el panel de socios, códigos, sorteos ni fichas existentes.

## Acuerdo de negocio
- Marca: Publinexthn. Titular comercial: Diana. Sublicuentas: operador y proveedor.
- Diana vende, cobra, renueva, promociona combos y capta clientes; no gestiona cuentas madre.
- Sublicuentas asigna perfiles, compra/activa cuentas, mantiene dominios, códigos, fichas y soporte técnico.
- Clientes importados del Excel de Diana, sin números de teléfono.
- El acceso del cliente debe basarse por defecto en códigos/enlaces protegidos; credenciales solo por excepción autorizada.
- Las fichas de Publinexthn muestran su logo, lema, método de pago y contacto propios.
- Sorteos: reutilizar módulo actual con segmentación obligatoria por alianza; Sublicuentas administra las campañas y Diana consulta métricas.
- No incluir estos clientes en liquidaciones del socio mayorista convencional. Crear 'Pendiente de liquidación Publinexthn'.

## Finanzas: valores en centavos enteros HNL
Por cada RENOVACIÓN cobrada y su costo verificado:
 ingreso - costo atribuible = utilidad
 Diana = 50% utilidad
 Sublicuentas = utilidad - Diana
 transferencia correspondiente = costo adelantado por Sublicuentas + participación Sublicuentas
Ejemplo: L150 venta; L75 costo; L75 utilidad; L37.50 cada negocio;
Diana transfiere L112.50.

Costos de cuentas compartidas: imputar gasto real a las renovaciones asociadas UNA SOLA VEZ;
mantener el costo de capacidad ociosa como gasto visible, no prorratearlo doble.
Costos pagados por adelantado para períodos futuros: separar caja/anticipo recuperable
de gasto reconocido del período. El motor puro de esta fase asume costo ya atribuido,
validado y reconocido; no reemplaza la futura contabilidad de anticipos.

## Cortes
- 1–15, ambos inclusive; 16–último día calendario local de Honduras.
- Filtrar cobros reales confirmados; no confundir vencimiento con fecha de cobro.
- Antes de liquidar: verificación de costos y cobros, previsualización y conciliación.
- Un solo pago de Diana por corte + comprobante y aprobación administrativa.
- Estados: BORRADOR, EN_REVISION, APROBADO, TRANSFERENCIA_REPORTADA, LIQUIDADO, AJUSTADO.
- Bloquear reingreso de movimientos ya liquidados; corregir solo mediante ajustes auditables.
- Un reporte Excel y PDF por corte, y consulta web/APK con los mismos datos backend.
- No incluir credenciales, códigos, identidad civil ni medios de pago en logs y exports financieros.

## Contrato de datos sugerido (reutilizar entidades existentes)
 allianceId, clientId, serviceId, accountId, renewalId, paymentId,
 importeVentaCentavos, costoRealCentavos, monedaProveedor, tasaCambio,
 proveedorIdInterno, periodoCostoDesde, periodoCostoHasta, paidBy,
 confirmadoPor, fechaCobroConfirmada, costoVerificadoPor,
 settlementId, estadoLiquidacion, auditId.

## Roles/visibilidad
- ADMIN_SUBLICUENTAS: acceso a toda alianza, compras, proveedores, cuentas, cortes y aprobar pagos.
- ALIANZA_PUBLINEXTHN: SOLO clientes, cobros y finanzas Publinexthn;
  puede iniciar pedidos, confirmar sus cobros, consultar reportes, adjuntar transferencia;
  no puede editar costo aprobado, crear usuario admin, consultar otras carteras o ver credenciales.
- Aplicar ALLIANCE_ID EN SERVIDOR en cada query y mutación, no solo filtros de UI.
- Cuenta de Diana: crear por flujo de invitación/autenticación existente, nunca credenciales hardcodeadas.

## Integración incremental
1. Backend/API: esquema de alianza, permisos, auditoría, cálculos probados, endpoints autenticados.
2. Web HQ: Centro de Alianzas + panel Diana (Inicio, clientes, ventas/pedidos,
 renovaciones, combos, analítica, rankings, ganancias, cortes, reportes,
 entregas, mi negocio y sorteos).
3. Bot Telegram: solicitudes de entrega/códigos con permisos, alertas de renovación,
 resúmenes y notificaciones de liquidación (sin credenciales en grupos).
4. APK: vistas del mismo backend; no duplicar las fórmulas financieras.
5. Importador Excel: validación previa, correspondencia de campos, detección de duplicados,
 lote reversible, vista previa, sin teléfonos.
6. QA: permisos cruzados, idempotencia, tasa de cambio, corte de febrero,
 ventas vencidas/no cobradas, pruebas de cierre y rollback.

## Datos de marca
Usar logo original aportado en conversación: personaje y wordmark Publinexthn, lema 'Tu pantalla, tu mundo'.
La ficha se personaliza por 'allianceId' y debe recuperar métodos de pago desde configuración segura.
No incluir cuentas bancarias, números de identidad o teléfonos en repositorio público.

## Pendiente para implementación
Esta fase solo agrega el motor matemático puro y esta especificación.
No afirma que exista un usuario Diana, que web/APK/bot estén actualizados
ni que se haya subido la cartera; faltan adaptación real de APIs, bases de datos y UI.
