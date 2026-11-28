const express = require('express');
const cors = require('cors');
const nodemailer = require('nodemailer');
require('dotenv').config();
const db = require('./db');

const app = express();

const PORT = process.env.PORT || 3000;
// URL pública del backend (se usa en el enlace de aprobación del correo)
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

// Middlewares
app.use(cors());
app.use(express.json());

/** Evita que texto escrito por un usuario rompa o altere el HTML del correo */
const escaparHtml = (t) =>
    String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// =========================================================================
// CONFIGURACIÓN DE NODEMAILER (ENVÍO DE CORREOS)
// Variables en .env: MAIL_USER, MAIL_PASS (contraseña de aplicación), ADMIN_EMAIL
// =========================================================================
const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: { user: process.env.MAIL_USER, pass: process.env.MAIL_PASS }
});

// =========================================================================
// 1. ENDPOINTS DE AUTENTICACIÓN (LOGIN, REGISTRO Y APROBACIÓN)
// =========================================================================

// Inicio de Sesión
app.post('/api/login', async (req, res) => {
    const { correo, contrasena } = req.body;

    try {
        const [filas] = await db.query('SELECT * FROM usuarios WHERE correo = ?', [correo]);

        if (filas.length === 0) {
            return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
        }

        const usuario = filas[0];

        if (usuario.password_hash !== contrasena) {
            return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
        }

        if (usuario.estado === 'pendiente') {
            return res.status(403).json({ error: 'Tu cuenta está pendiente de aprobación por Administración.' });
        }

        res.json({
            id: String(usuario.id),
            correo: usuario.correo,
            nombre: usuario.nombre || usuario.correo,
            rol: usuario.rol
        });
    } catch (error) {
        console.error('Error en /api/login:', error);
        res.status(500).json({ error: 'Error interno del servidor' });
    }
});

// Registro de Usuario
app.post('/api/registro', async (req, res) => {
    const { nombre, correo, telefono, rol, contrasena } = req.body;

    if (!nombre || !correo || !contrasena || String(contrasena).length < 6) {
        return res.status(400).json({ error: 'Completa nombre, correo y una contraseña de al menos 6 caracteres.' });
    }

    const rolFinal = rol === 'trabajador' ? 'trabajador' : 'cliente';

    try {
        const [existe] = await db.query('SELECT correo FROM usuarios WHERE correo = ?', [correo]);
        if (existe.length > 0) {
            return res.status(400).json({ error: 'Este correo ya está registrado.' });
        }

        const estadoInicial = rolFinal === 'trabajador' ? 'pendiente' : 'activo';

        const [resultado] = await db.query(
            'INSERT INTO usuarios (nombre, correo, telefono, password_hash, rol, estado) VALUES (?, ?, ?, ?, ?, ?)',
            [nombre, correo, telefono || null, contrasena, rolFinal, estadoInicial]
        );
        const id_usuario = resultado.insertId;

        if (rolFinal === 'trabajador') {
            const mailOptions = {
                from: `"Sistema Olenka Y Ezis" <${process.env.MAIL_USER}>`,
                to: process.env.ADMIN_EMAIL,
                subject: '⚠️ Nueva Solicitud de Trabajador Pendiente',
                html: `
                    <h2 style="color: #d81b60;">Solicitud de Acceso - Personal de Mostrador</h2>
                    <p><strong>Nombre:</strong> ${escaparHtml(nombre)}</p>
                    <p><strong>Correo:</strong> ${escaparHtml(correo)}</p>
                    <p><strong>Teléfono:</strong> ${escaparHtml(telefono) || 'No proporcionado'}</p>
                    <br>
                    <a href="${BASE_URL}/api/aprobar-usuario/${id_usuario}"
                       style="background-color: #117A65; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block; font-weight: bold;">
                       ✅ Aprobar Trabajador
                    </a>
                `
            };

            transporter.sendMail(mailOptions, (err) => {
                if (err) console.error('Error enviando alerta al admin:', err);
            });
        }

        res.status(201).json({ mensaje: 'Cuenta creada exitosamente.' });
    } catch (error) {
        console.error('Error en /api/registro:', error);
        res.status(500).json({ error: 'Error interno del servidor.' });
    }
});

// Aprobación rápida vía enlace de correo
app.get('/api/aprobar-usuario/:id', async (req, res) => {
    const userId = req.params.id;
    try {
        await db.query("UPDATE usuarios SET estado = 'activo' WHERE id = ?", [userId]);
        res.send(`
            <div style="font-family: sans-serif; text-align: center; padding: 50px;">
                <h1 style="color: #117A65;">✅ ¡Trabajador Aprobado!</h1>
                <p>El perfil <strong>${escaparHtml(userId)}</strong> ha sido activado con éxito en el sistema.</p>
                <p>Ya puede iniciar sesión en la aplicación de mostrador.</p>
            </div>
        `);
    } catch (error) {
        console.error('Error en /api/aprobar-usuario:', error);
        res.status(500).send('<h1 style="color: #C0392B; text-align: center; padding: 50px;">❌ Error al aprobar usuario.</h1>');
    }
});

// =========================================================================
// 2. ENDPOINTS DE PRODUCTOS (CATÁLOGO)
// =========================================================================

app.get('/api/productos', async (req, res) => {
    try {
        const [productos] = await db.query('SELECT * FROM productos ORDER BY id DESC');
        res.json(productos);
    } catch (error) {
        console.error('Error en GET /api/productos:', error);
        res.status(500).json({ mensaje: 'Error al obtener productos' });
    }
});

app.post('/api/productos', async (req, res) => {
    const { nombre, categoria, descripcion, sabor, precio, stock, imagen, badge, porciones } = req.body;
    const id = 'prod-' + Date.now();

    try {
        await db.query(
            `INSERT INTO productos (id, nombre, categoria, descripcion, sabor, precio, stock, imagen, badge, porciones)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [id, nombre, categoria, descripcion, sabor, precio, stock, imagen, badge || null, porciones || null]
        );

        res.status(201).json({ id, ...req.body });
    } catch (error) {
        console.error('Error en POST /api/productos:', error);
        res.status(500).json({ mensaje: 'Error al crear producto' });
    }
});

app.patch('/api/productos/:id/stock', async (req, res) => {
    const { id } = req.params;
    const { stock } = req.body;

    try {
        await db.query('UPDATE productos SET stock = ? WHERE id = ?', [stock, id]);
        const [actualizado] = await db.query('SELECT * FROM productos WHERE id = ?', [id]);
        res.json(actualizado[0]);
    } catch (error) {
        console.error('Error en PATCH /api/productos/:id/stock:', error);
        res.status(500).json({ mensaje: 'Error al actualizar stock' });
    }
});

app.patch('/api/productos/:id/precio', async (req, res) => {
    const { id } = req.params;
    const { precio } = req.body;

    try {
        await db.query('UPDATE productos SET precio = ? WHERE id = ?', [precio, id]);
        const [actualizado] = await db.query('SELECT * FROM productos WHERE id = ?', [id]);
        res.json(actualizado[0]);
    } catch (error) {
        console.error('Error en PATCH /api/productos/:id/precio:', error);
        res.status(500).json({ mensaje: 'Error al actualizar precio' });
    }
});

app.delete('/api/productos/:id', async (req, res) => {
    const { id } = req.params;

    try {
        await db.query('DELETE FROM productos WHERE id = ?', [id]);
        res.status(204).send();
    } catch (error) {
        console.error('Error en DELETE /api/productos/:id:', error);
        res.status(500).json({ mensaje: 'Error al eliminar producto' });
    }
});

// =========================================================================
// 3. ENDPOINTS DE VENTAS Y FACTURACIÓN
// =========================================================================

app.get('/api/ventas', async (req, res) => {
    try {
        const [ventas] = await db.query('SELECT * FROM ventas ORDER BY fecha DESC');
        const resultado = ventas.map((v) => ({
            ...v,
            items: typeof v.items === 'string' ? JSON.parse(v.items) : v.items,
            facturado: Boolean(v.facturado)
        }));
        res.json(resultado);
    } catch (error) {
        console.error('Error en GET /api/ventas:', error);
        res.status(500).json({ mensaje: 'Error al obtener ventas' });
    }
});

app.post('/api/ventas', async (req, res) => {
    const { items, trabajadorId, trabajadorNombre, metodoPago } = req.body;

    const total = items.reduce((acc, i) => acc + i.importe, 0);
    const subtotal = Math.round((total / 1.16) * 100) / 100;
    const iva = Math.round((total - subtotal) * 100) / 100;
    const folio = 'TK-' + Math.floor(1000 + Math.random() * 9000);
    const fecha = new Date().toISOString();

    try {
        await db.query(
            `INSERT INTO ventas (folio, fecha, trabajadorId, trabajadorNombre, items, subtotal, iva, total, facturado, metodoPago)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [folio, fecha, trabajadorId, trabajadorNombre, JSON.stringify(items), subtotal, iva, total, false, metodoPago]
        );

        const nuevaVenta = {
            folio, fecha, trabajadorId, trabajadorNombre, items, subtotal, iva, total, facturado: false, metodoPago
        };

        res.status(201).json(nuevaVenta);
    } catch (error) {
        console.error('Error en POST /api/ventas:', error);
        res.status(500).json({ mensaje: 'Error al registrar la venta' });
    }
});

app.get('/api/facturas', async (req, res) => {
    try {
        const [facturas] = await db.query('SELECT * FROM facturas ORDER BY fechaEmision DESC');
        const resultado = facturas.map((f) => ({
            ...f,
            items: typeof f.items === 'string' ? JSON.parse(f.items) : f.items
        }));
        res.json(resultado);
    } catch (error) {
        console.error('Error en GET /api/facturas:', error);
        res.status(500).json({ mensaje: 'Error al obtener facturas' });
    }
});

app.post('/api/facturas', async (req, res) => {
    const { folioTicket, rfc, razonSocial, codigoPostal, regimenFiscal, usoCFDI, correo } = req.body;

    try {
        const [tickets] = await db.query('SELECT * FROM ventas WHERE folio = ?', [folioTicket]);
        if (tickets.length === 0) {
            return res.status(404).json({ mensaje: 'Ticket no encontrado' });
        }

        const ticket = tickets[0];
        const items = typeof ticket.items === 'string' ? JSON.parse(ticket.items) : ticket.items;
        const uuidSAT = '4A8F' + Math.random().toString(36).substring(2, 10).toUpperCase() + '-A528-9842FBC91024';
        const folioFactura = 'FAC-2026-' + Math.floor(1000 + Math.random() * 9000);
        const fechaEmision = new Date().toISOString();

        await db.query(
            `INSERT INTO facturas (folioFactura, folioTicket, uuidSAT, rfcReceptor, razonSocial, codigoPostal, regimenFiscal, usoCFDI, correo, fechaEmision, subtotal, iva, total, items)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [folioFactura, folioTicket, uuidSAT, rfc, razonSocial, codigoPostal, regimenFiscal, usoCFDI, correo, fechaEmision, ticket.subtotal, ticket.iva, ticket.total, JSON.stringify(items)]
        );

        await db.query('UPDATE ventas SET facturado = true, uuidFactura = ? WHERE folio = ?', [uuidSAT, folioTicket]);

        const nuevaFactura = {
            folioFactura, folioTicket, uuidSAT, rfcReceptor: rfc, razonSocial, codigoPostal, regimenFiscal, usoCFDI, correo,
            fechaEmision, subtotal: ticket.subtotal, iva: ticket.iva, total: ticket.total, items
        };

        res.status(201).json(nuevaFactura);
    } catch (error) {
        console.error('Error en POST /api/facturas:', error);
        res.status(500).json({ mensaje: 'Error al emitir factura' });
    }
});

// =========================================================================
// 4. ENDPOINTS DE PEDIDOS
// =========================================================================

const ESTADOS_PEDIDO = ['Pendiente', 'En Horno', 'Decorando', 'Listo', 'Entregado', 'Cancelado'];
const METODOS_ENTREGA = ['Sucursal', 'Domicilio'];

class ErrorNegocio extends Error { }

const aISO = (f) => (f ? new Date(f).toISOString() : '');

async function consultarPedidos(whereSql = '', params = []) {
    const [filas] = await db.query(
        `SELECT p.*, u.nombre AS cliente_nombre, u.telefono AS cliente_telefono, u.correo AS cliente_email
         FROM pedidos p
         LEFT JOIN usuarios u ON u.id = p.id_cliente
         ${whereSql}
         ORDER BY p.fecha_pedido DESC`,
        params
    );
    if (filas.length === 0) return [];

    const [detalles] = await db.query(
        `SELECT lp.id_lista, lp.id_producto, lp.cantidad, lp.precio_unitario, lp.notas, pr.nombre
         FROM lista_productos lp
         LEFT JOIN productos pr ON pr.id = lp.id_producto COLLATE utf8mb4_0900_ai_ci
         WHERE lp.id_lista IN (?)
         ORDER BY lp.id_detalle`,
        [filas.map((f) => f.id_lista)]
    );

    const porLista = new Map();
    for (const d of detalles) {
        if (!porLista.has(d.id_lista)) porLista.set(d.id_lista, []);
        porLista.get(d.id_lista).push({
            productoId: d.id_producto,
            nombre: d.nombre || 'Producto eliminado',
            cantidad: Number(d.cantidad),
            precioUnitario: Number(d.precio_unitario),
            importe: Math.round(Number(d.precio_unitario) * Number(d.cantidad) * 100) / 100,
            notas: d.notas || undefined
        });
    }

    return filas.map((f) => ({
        id: 'PED-' + f.id_pedido,
        clienteId: String(f.id_cliente),
        clienteNombre: f.cliente_nombre || 'Cliente',
        clienteTelefono: f.cliente_telefono || '',
        clienteEmail: f.cliente_email || '',
        sucursalId: f.sucursal_id,
        sucursalNombre: f.sucursal_nombre,
        fechaCreacion: aISO(f.fecha_pedido),
        fechaEntregaEstimada: aISO(f.fecha_entrega_estimada),
        items: porLista.get(f.id_lista) || [],
        subtotal: Number(f.subtotal),
        costoEnvio: Number(f.costo_envio),
        total: Number(f.total),
        metodoEntrega: f.metodo_entrega,
        direccionEntrega: f.direccion_entrega || undefined,
        metodoPago: f.metodo_pago,
        estado: f.estado,
        notasEspeciales: f.notas_especiales || undefined
    }));
}

app.get('/api/pedidos', async (req, res) => {
    try {
        res.json(await consultarPedidos());
    } catch (error) {
        console.error('Error en GET /api/pedidos:', error);
        res.status(500).json({ mensaje: 'Error al obtener pedidos' });
    }
});

app.get('/api/pedidos/cliente/:id', async (req, res) => {
    try {
        res.json(await consultarPedidos('WHERE p.id_cliente = ?', [req.params.id]));
    } catch (error) {
        console.error('Error en GET /api/pedidos/cliente/:id:', error);
        res.status(500).json({ mensaje: 'Error al obtener tus pedidos' });
    }
});

app.get('/api/pedidos/sucursal/:id', async (req, res) => {
    try {
        res.json(await consultarPedidos('WHERE p.sucursal_id = ?', [req.params.id]));
    } catch (error) {
        console.error('Error en GET /api/pedidos/sucursal/:id:', error);
        res.status(500).json({ mensaje: 'Error al obtener pedidos de la sucursal' });
    }
});

app.post('/api/pedidos', async (req, res) => {
    const {
        clienteId, sucursalId, sucursalNombre, items, costoEnvio,
        metodoEntrega, direccionEntrega, metodoPago, notasEspeciales, fechaEntregaEstimada
    } = req.body;

    if (!clienteId || !sucursalId || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ mensaje: 'Faltan datos del pedido (cliente, sucursal o productos).' });
    }

    const conn = await db.getConnection();
    let idNuevo = null;

    try {
        await conn.beginTransaction();

        const idsProductos = [...new Set(items.map((i) => i.productoId))];
        const [productos] = await conn.query(
            'SELECT id, nombre, precio, stock FROM productos WHERE id IN (?) FOR UPDATE',
            [idsProductos]
        );
        const mapa = new Map(productos.map((p) => [p.id, p]));

        let subtotal = 0;
        const lineas = [];
        for (const it of items) {
            const prod = mapa.get(it.productoId);
            const cant = Math.floor(Number(it.cantidad));
            if (!prod || !(cant > 0)) throw new ErrorNegocio('Hay un producto inválido en el pedido.');
            if (cant > prod.stock) {
                throw new ErrorNegocio(`No hay stock suficiente de "${prod.nombre}" (disponibles: ${prod.stock}).`);
            }
            prod.stock -= cant;
            const precio = Number(prod.precio);
            subtotal += precio * cant;
            lineas.push({ idProducto: prod.id, cantidad: cant, precio, notas: it.notas || null });
        }

        subtotal = Math.round(subtotal * 100) / 100;
        const entrega = METODOS_ENTREGA.includes(metodoEntrega) ? metodoEntrega : 'Sucursal';
        const envio = entrega === 'Domicilio' ? Math.max(0, Number(costoEnvio) || 0) : 0;
        const total = Math.round((subtotal + envio) * 100) / 100;
        const idLista = 'LST-' + Date.now() + '-' + Math.floor(Math.random() * 1000);

        const [resultado] = await conn.query(
            `INSERT INTO pedidos
               (id_cliente, id_lista, fecha_pedido, sucursal_id, sucursal_nombre, fecha_entrega_estimada,
                subtotal, costo_envio, total, metodo_entrega, direccion_entrega, metodo_pago, estado, notas_especiales)
             VALUES (?, ?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pendiente', ?)`,
            [
                clienteId, idLista, sucursalId, sucursalNombre || '',
                fechaEntregaEstimada ? new Date(fechaEntregaEstimada) : null,
                subtotal, envio, total, entrega, direccionEntrega || null,
                metodoPago || 'Efectivo en Entrega', notasEspeciales || null
            ]
        );
        idNuevo = resultado.insertId;

        for (const l of lineas) {
            await conn.query(
                'INSERT INTO lista_productos (id_lista, id_producto, cantidad, precio_unitario, notas) VALUES (?, ?, ?, ?, ?)',
                [idLista, l.idProducto, l.cantidad, l.precio, l.notas]
            );
            await conn.query('UPDATE productos SET stock = stock - ? WHERE id = ?', [l.cantidad, l.idProducto]);
        }

        await conn.commit();
    } catch (error) {
        await conn.rollback();
        conn.release();
        if (error instanceof ErrorNegocio) {
            return res.status(400).json({ mensaje: error.message });
        }
        console.error('Error en POST /api/pedidos:', error);
        return res.status(500).json({ mensaje: 'Error al registrar el pedido' });
    }

    conn.release();

    try {
        const [pedido] = await consultarPedidos('WHERE p.id_pedido = ?', [idNuevo]);
        res.status(201).json(pedido);
    } catch (error) {
        console.error('Pedido guardado, pero falló la lectura para responder:', error);
        res.status(500).json({ mensaje: 'El pedido se guardó, pero no se pudo cargar su detalle. Recarga la página.' });
    }
});

app.patch('/api/pedidos/:id/estado', async (req, res) => {
    const idNum = parseInt(String(req.params.id).replace(/\D/g, ''), 10);
    const { estado } = req.body;

    if (!idNum || !ESTADOS_PEDIDO.includes(estado)) {
        return res.status(400).json({ mensaje: 'Pedido o estado inválido.' });
    }

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();

        const [filas] = await conn.query(
            'SELECT estado, id_lista FROM pedidos WHERE id_pedido = ? FOR UPDATE',
            [idNum]
        );
        if (filas.length === 0) {
            await conn.rollback();
            return res.status(404).json({ mensaje: 'Pedido no encontrado.' });
        }

        const { estado: previo, id_lista: idLista } = filas[0];
        if (previo === 'Cancelado' && estado !== 'Cancelado') {
            await conn.rollback();
            return res.status(400).json({ mensaje: 'Un pedido cancelado no se puede reactivar.' });
        }

        await conn.query('UPDATE pedidos SET estado = ? WHERE id_pedido = ?', [estado, idNum]);

        if (estado === 'Cancelado' && previo !== 'Cancelado') {
            const [lineas] = await conn.query(
                'SELECT id_producto, cantidad FROM lista_productos WHERE id_lista = ?',
                [idLista]
            );
            for (const l of lineas) {
                await conn.query('UPDATE productos SET stock = stock + ? WHERE id = ?', [l.cantidad, l.id_producto]);
            }
        }

        await conn.commit();
    } catch (error) {
        await conn.rollback();
        conn.release();
        console.error('Error en PATCH /api/pedidos/:id/estado:', error);
        return res.status(500).json({ mensaje: 'Error al actualizar el estado del pedido' });
    }

    conn.release();

    try {
        const [pedido] = await consultarPedidos('WHERE p.id_pedido = ?', [idNum]);
        res.json(pedido);
    } catch (error) {
        console.error('Estado actualizado, pero falló la lectura para responder:', error);
        res.status(500).json({ mensaje: 'El estado se actualizó, pero no se pudo cargar el pedido. Recarga la página.' });
    }
});

// =========================================================================
// 5. ENDPOINTS DE CHAT ENTRE LOCALES Y CHATBOT ASISTENTE
// =========================================================================

async function inicializarTablaChat() {
    try {
        await db.query(`
            CREATE TABLE IF NOT EXISTS mensajes_chat (
                id_mensaje INT AUTO_INCREMENT PRIMARY KEY,
                sala VARCHAR(80) NOT NULL DEFAULT 'general',
                remitente_id VARCHAR(60) NULL,
                remitente_nombre VARCHAR(120) NOT NULL,
                remitente_rol VARCHAR(30) NOT NULL DEFAULT 'cliente',
                es_bot BOOLEAN NOT NULL DEFAULT FALSE,
                mensaje TEXT NOT NULL,
                fecha DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        `);
        console.log('✅ Tabla mensajes_chat verificada/lista');
    } catch (error) {
        console.error('❌ Error creando tabla mensajes_chat:', error.message);
    }
}

/** Genera la respuesta del chatbot usando MySQL en tiempo real (y Gemini API si está configurada) */
async function generarRespuestaBot(textoUsuario, sala = 'general') {
    const texto = String(textoUsuario || '').trim();
    const textoLimpio = texto.replace(/@bot/gi, '').trim();

    // 1. Obtener contexto real desde la BD
    const [productos] = await db.query(
        'SELECT nombre, sabor, precio, stock FROM productos WHERE stock > 0 ORDER BY nombre ASC'
    );
    const resumenCatalogo = productos.length > 0
        ? productos.map((p) => `${p.nombre} (${p.sabor || 'clásico'}) - $${p.precio} [Stock: ${p.stock}]`).join('; ')
        : 'Sin productos con stock registrado por el momento';

    // Buscar si mencionó un folio de pedido (ej. PED-15 o #15)
    let infoPedido = '';
    const matchPedido = textoLimpio.match(/(?:ped-?|#)(\d+)/i);
    if (matchPedido) {
        const idPedido = Number(matchPedido[1]);
        const [pedidos] = await db.query(
            'SELECT id_pedido, sucursal_nombre, estado, total, metodo_entrega FROM pedidos WHERE id_pedido = ?',
            [idPedido]
        );
        if (pedidos.length > 0) {
            const p = pedidos[0];
            infoPedido = `El pedido PED-${p.id_pedido} de la sucursal "${p.sucursal_nombre}" está en estado "${p.estado}" (${p.metodo_entrega}, total $${p.total}).`;
        } else {
            infoPedido = `No encontré ningún pedido con el folio PED-${idPedido}.`;
        }
    }

    // 2. Si existe GEMINI_API_KEY en .env, usar IA con los datos reales de la pastelería
    if (process.env.GEMINI_API_KEY) {
        try {
            const promptSistema = `Eres el asistente virtual de la pastelería "Olenka Y Ezis" operando en la sala de chat "${sala}".
Responde de forma breve, amable y directa en español (máximo 3 oraciones).
Catálogo disponible hoy: ${resumenCatalogo}.
${infoPedido ? `Dato del pedido consultado: ${infoPedido}` : ''}`;

            const resp = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${process.env.GEMINI_API_KEY}`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        contents: [{ parts: [{ text: `${promptSistema}\n\nMensaje del usuario: ${textoLimpio}` }] }]
                    })
                }
            );

            if (resp.ok) {
                const data = await resp.json();
                const textoIA = data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (textoIA) return textoIA.trim();
            }
        } catch (err) {
            console.error('Aviso: fallo llamada a Gemini API, usando respuesta local de respaldo:', err.message);
        }
    }

    // 3. Respuesta automática inteligente basada en BD (funciona sin API Key)
    const lower = textoLimpio.toLowerCase();

    if (infoPedido) {
        return `📦 ${infoPedido}`;
    }

    if (lower.includes('stock') || lower.includes('precio') || lower.includes('pastel') || lower.includes('menu') || lower.includes('menú') || lower.includes('disponible')) {
        if (productos.length === 0) {
            return 'Por el momento no hay productos con stock disponible en el sistema.';
        }
        const listaCorta = productos.slice(0, 6).map((p) => `• ${p.nombre}: $${p.precio} (${p.stock} disp.)`).join('\n');
        return `🎂 Estos son los productos disponibles actualmente:\n${listaCorta}`;
    }

    if (lower.includes('pedido') || lower.includes('orden') || lower.includes('estado')) {
        const [pendientes] = await db.query(
            "SELECT COUNT(*) AS total FROM pedidos WHERE estado IN ('Pendiente', 'En Horno', 'Decorando')"
        );
        return `🧁 Actualmente hay ${pendientes[0].total} pedidos activos en preparación. Si quieres consultar uno en específico, escribe su número (ej. "PED-1").`;
    }

    if (lower.includes('sucursal') || lower.includes('local') || lower.includes('envio') || lower.includes('envío')) {
        return '🏪 Contamos con entrega en Sucursal y envío a Domicilio. Puedes coordinar existencias entre locales escribiendo aquí o consultarme el stock con "@bot stock".';
    }

    return '👋 ¡Hola! Soy el asistente de Olenka Y Ezis. Puedes consultarme por disponibilidad ("stock"), precios del menú o el estado de un pedido escribiendo su folio (ej. "PED-1").';
}

// Obtener historial de mensajes de una sala o chat entre locales
app.get('/api/chat/mensajes/:sala', async (req, res) => {
    const sala = req.params.sala || 'general';
    try {
        const [filas] = await db.query(
            'SELECT * FROM mensajes_chat WHERE sala = ? ORDER BY id_mensaje ASC LIMIT 100',
            [sala]
        );
        res.json(filas.map((m) => ({
            id: m.id_mensaje,
            sala: m.sala,
            remitenteId: m.remitente_id,
            remitenteNombre: m.remitente_nombre,
            remitenteRol: m.remitente_rol,
            esBot: Boolean(m.es_bot),
            mensaje: m.mensaje,
            fecha: aISO(m.fecha)
        })));
    } catch (error) {
        console.error('Error en GET /api/chat/mensajes/:sala:', error);
        res.status(500).json({ mensaje: 'Error al cargar los mensajes del chat' });
    }
});

// Enviar mensaje al chat entre locales (y disparar el chatbot si se menciona @bot o invocarBot=true)
app.post('/api/chat/mensajes', async (req, res) => {
    const {
        sala = 'general',
        remitenteId = null,
        remitenteNombre = 'Usuario',
        remitenteRol = 'cliente',
        mensaje,
        invocarBot = false
    } = req.body;

    if (!mensaje || !String(mensaje).trim()) {
        return res.status(400).json({ mensaje: 'El mensaje no puede estar vacío.' });
    }

    try {
        // 1. Guardar mensaje del usuario / local
        const [resUser] = await db.query(
            `INSERT INTO mensajes_chat (sala, remitente_id, remitente_nombre, remitente_rol, es_bot, mensaje, fecha)
             VALUES (?, ?, ?, ?, FALSE, ?, NOW())`,
            [sala, remitenteId, remitenteNombre, remitenteRol, String(mensaje).trim()]
        );

        const mensajeUsuario = {
            id: resUser.insertId,
            sala,
            remitenteId,
            remitenteNombre,
            remitenteRol,
            esBot: false,
            mensaje: String(mensaje).trim(),
            fecha: new Date().toISOString()
        };

        // 2. Verificar si debe responder el chatbot (mención @bot, sala 'bot', o flag invocarBot)
        const debeResponderBot = Boolean(invocarBot) || sala === 'bot' || /@bot\b/i.test(mensaje);
        let respuestaBot = null;

        if (debeResponderBot) {
            const textoBot = await generarRespuestaBot(mensaje, sala);
            const [resBot] = await db.query(
                `INSERT INTO mensajes_chat (sala, remitente_id, remitente_nombre, remitente_rol, es_bot, mensaje, fecha)
                 VALUES (?, 'bot-olenka', 'Asistente Olenka', 'bot', TRUE, ?, NOW())`,
                [sala, textoBot]
            );

            respuestaBot = {
                id: resBot.insertId,
                sala,
                remitenteId: 'bot-olenka',
                remitenteNombre: 'Asistente Olenka',
                remitenteRol: 'bot',
                esBot: true,
                mensaje: textoBot,
                fecha: new Date().toISOString()
            };
        }

        res.status(201).json({ mensajeUsuario, respuestaBot });
    } catch (error) {
        console.error('Error en POST /api/chat/mensajes:', error);
        res.status(500).json({ mensaje: 'Error al enviar el mensaje' });
    }
});

// Endpoint directo para widget de Chatbot (sin guardar en salas entre locales)
app.post('/api/chat', async (req, res) => {
    const { mensaje, sala = 'widget' } = req.body;

    if (!mensaje || !String(mensaje).trim()) {
        return res.status(400).json({ error: 'El mensaje está vacío.' });
    }

    try {
        const respuesta = await generarRespuestaBot(mensaje, sala);
        res.json({ respuesta });
    } catch (error) {
        console.error('Error en POST /api/chat:', error);
        res.status(500).json({ error: 'No se pudo procesar la consulta del chatbot.' });
    }
});

// =========================================================================
// ARRANCAR SERVIDOR
// =========================================================================
inicializarTablaChat().then(() => {
    app.listen(PORT, () => {
        console.log('✅ Rutas de pedidos y chat cargadas');
        console.log(`🚀 Servidor Backend escuchando en http://localhost:${PORT}`);
    });
});