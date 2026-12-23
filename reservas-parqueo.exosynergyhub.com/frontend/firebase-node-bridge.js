/**
 * firebase-node-bridge.js
 * Capa de compatibilidad entre el frontend actualizado (V1 y V2) y el backend
 * independiente Node.js + Express + MariaDB (window.apiClient).
 *
 * Permite ejecutar TODAS las funcionalidades (Croquis SVG Zona 1/2,
 * Temporizadores en vivo, Identificación en perfil/admin, Activación por
 * correo, Carga masiva CSV Drag & Drop, Reportes Excel por rango, Liberación
 * voluntaria de espacios de pago, Ustedeo y Bottom Sheets V2) sin cargar
 * ningún SDK ni servidor de Firebase.
 */
(function () {
  'use strict';

  const POLL_INTERVAL_MS = 15000;
  const listeners = new Map(); // key -> Set<callback>
  const cache = {
    usuarios: [],
    espacios: [],
    reservas: [],
    configuracion: {},
    excepciones: [],
    bloqueos_temporales: []
  };
  let pollTimer = null;
  let initialLoadDone = false;
  let refreshPromise = null;

  function makeTimestampObj(val) {
    if (!val) return null;
    if (typeof val === 'object' && typeof val.toDate === 'function') return val;
    const d = new Date(val);
    if (isNaN(d.getTime())) return null;
    return {
      seconds: Math.floor(d.getTime() / 1000),
      nanoseconds: (d.getTime() % 1000) * 1e6,
      toDate: () => d,
      toMillis: () => d.getTime(),
      toISOString: () => d.toISOString()
    };
  }

  function mapUserFromApi(u) {
    if (!u) return null;
    const id = String(u.id);
    let isBloqueado = !!u.bloqueado;
    let bloqueadoHastaFmt = null;
    let motivoBloqueoFmt = u.motivoBloqueo || '';
    if (isBloqueado && u.bloqueadoHasta) {
      const bDate = new Date(u.bloqueadoHasta);
      if (!isNaN(bDate.getTime())) {
        if (bDate.getTime() <= Date.now()) {
          // Suspensión ya vencida
          isBloqueado = false;
          bloqueadoHastaFmt = null;
          motivoBloqueoFmt = '';
        } else {
          try {
            bloqueadoHastaFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Costa_Rica' }).format(bDate);
          } catch (_) {
            bloqueadoHastaFmt = bDate.toISOString().split('T')[0];
          }
        }
      } else if (typeof u.bloqueadoHasta === 'string') {
        bloqueadoHastaFmt = u.bloqueadoHasta.split('T')[0];
      }
    }
    return {
      ...u,
      id,
      uid: id,
      nombre: u.nombre || u.name || '',
      name: u.name || u.nombre || '',
      email: (u.email || '').toLowerCase(),
      rol: u.rol || u.role || 'USUARIO_ESTANDAR',
      role: u.role || u.rol || 'USUARIO_ESTANDAR',
      identificacion: u.identificacion || '',
      identificacionNorm: u.identificacionNorm
        ? String(u.identificacionNorm).trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
        : (u.identificacion ? String(u.identificacion).trim().toUpperCase().replace(/[^A-Z0-9]/g, '') : ''),
      vehiculoPlaca: u.vehiculoPlaca !== undefined ? u.vehiculoPlaca : (u.vehiclePlate || ''),
      vehiclePlate: u.vehiclePlate !== undefined ? u.vehiclePlate : (u.vehiculoPlaca || ''),
      vehiculoModelo: u.vehiculoModelo !== undefined ? u.vehiculoModelo : (u.vehicleModel || ''),
      vehicleModel: u.vehicleModel !== undefined ? u.vehicleModel : (u.vehiculoModelo || ''),
      deduccionPlanillaVerificada: !!u.deduccionPlanillaVerificada,
      codigoCarnet: u.codigoCarnet || '',
      tokenPerfil: u.tokenPerfil || '',
      estadoActivacion: u.estadoActivacion || 'ACTIVO',
      loginPorTokenHabilitado: !!u.loginPorTokenHabilitado,
      tokenActivacionExpira: u.tokenActivacionExpira || null,
      tokenExpiraEnMs: u.tokenActivacionExpira ? new Date(u.tokenActivacionExpira).getTime() : null,
      eliminado: !!u.eliminado,
      bloqueado: isBloqueado,
      bloqueadoHasta: bloqueadoHastaFmt,
      motivoBloqueo: motivoBloqueoFmt
    };
  }

  function mapReservationFromApi(r) {
    if (!r) return null;
    const id = String(r.id);
    const code = r.code || r.reservationCode || '';
    const isCancelled = r.status === 'cancelled' || r.rawStatus === 'Cancelada' || r.rawStatus === 'Ausente';
    const isAusente = r.isAusente || r.rawStatus === 'Ausente' || r.estadoAsistencia === 'AUSENTE';
    return {
      ...r,
      id,
      code,
      reservationCode: code,
      status: isCancelled ? 'cancelled' : (r.status === 'pending_payment' || r.estadoPago === 'PEND. CONFIRM. PAGO' ? 'pending_payment' : (r.status || 'confirmed')),
      estadoAsistencia: isAusente ? 'AUSENTE' : (r.estadoAsistencia || (isCancelled ? 'CANCELADA' : (r.vehicleExited ? 'EXCEDIDO_COMPLETADO' : (r.gateConfirmed ? 'PRESENTE' : 'PENDIENTE')))),
      isGratis: r.isGratis !== undefined ? Boolean(r.isGratis) : (Number(r.amount || 0) === 0),
      isCarPooling: Boolean(r.isCarPooling),
      acompanantesCarpooling: Array.isArray(r.carpoolingCompaneros)
        ? r.carpoolingCompaneros
        : (typeof r.carpoolingCompaneros === 'string' && r.carpoolingCompaneros.trim()
          ? (() => { try { return JSON.parse(r.carpoolingCompaneros); } catch (_) { return []; } })()
          : []),
      metodoPago: r.metodoPago || r.paymentMethod || (Number(r.amount || 0) > 0 ? 'PLANILLA' : 'GRATIS'),
      estadoPago: r.estadoPago || r.paymentStatus || 'Aprobado',
      montoCobrado: Number(r.amount || r.montoTarifa || 0),
      montoTarifa: Number(r.amount || r.montoTarifa || 0),
      totalPagar: Number(r.amount || r.montoTarifa || 0),
      createdAt: makeTimestampObj(r.createdAt) || r.createdAt
    };
  }

  function makeDocSnapshot(id, data, coll = null) {
    const exists = data !== null && data !== undefined;
    return {
      id: String(id),
      exists,
      ref: coll ? makeDocRef(coll, id) : undefined,
      data: () => (exists ? { ...data } : undefined)
    };
  }

  function makeQuerySnapshot(arr, coll = null) {
    const docs = arr.map(item => makeDocSnapshot(item.id, item, coll));
    return {
      empty: docs.length === 0,
      size: docs.length,
      docs,
      forEach: (cb) => docs.forEach(cb)
    };
  }

  function getListenerSet(key) {
    if (!listeners.has(key)) listeners.set(key, new Set());
    return listeners.get(key);
  }

  function emit(key, payload) {
    const set = listeners.get(key);
    if (!set) return;
    set.forEach(cb => {
      try { cb(payload); } catch (e) { console.warn('[Bridge listener error]', key, e); }
    });
  }

  const lastEmittedSnapshots = new Map();

  function emitIfChanged(key, dataObj, snapshotFactory) {
    let serialized = '';
    try { serialized = JSON.stringify(dataObj); } catch (_) { serialized = String(Math.random()); }
    if (lastEmittedSnapshots.get(key) === serialized) return;
    lastEmittedSnapshots.set(key, serialized);
    emit(key, snapshotFactory());
  }

  function emitAll() {
    emit('usuarios', makeQuerySnapshot(cache.usuarios, 'usuarios'));
    emit('espacios', makeQuerySnapshot(cache.espacios, 'espacios'));
    emit('reservas', makeQuerySnapshot(cache.reservas, 'reservas'));
    emit('excepciones', makeQuerySnapshot(cache.excepciones, 'excepciones'));
    emit('bloqueos_temporales', makeQuerySnapshot(cache.bloqueos_temporales, 'bloqueos_temporales'));
    emitIfChanged('configuracion/diasSemana', cache.configuracion.diasSemana, () =>
      makeDocSnapshot('diasSemana', cache.configuracion.diasSemana, 'configuracion')
    );
    emitIfChanged('configuracion/parametros', cache.configuracion.parametros, () =>
      makeDocSnapshot('parametros', cache.configuracion.parametros, 'configuracion')
    );
    emitIfChanged('configuracion/integraciones', cache.configuracion.integraciones, () =>
      makeDocSnapshot('integraciones', cache.configuracion.integraciones, 'configuracion')
    );
  }

  async function refreshAll(silent = true) {
    if (!window.apiClient) return;
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
      try {
        const [spRes, rsRes, usRes, cfRes, exRes, liveRes] = await Promise.all([
          window.apiClient.getSpaces().catch(() => null),
          window.apiClient.getReservations().catch(() => null),
          window.apiClient.getUsers().catch(() => null),
          window.apiClient.getConfig().catch(() => null),
          window.apiClient.getExceptions().catch(() => null),
          window.apiClient.getLiveStatus().catch(() => null)
        ]);

        if (spRes && (spRes.spaces || spRes.data)) {
          cache.espacios = (spRes.spaces || spRes.data).map(s => ({ ...s, id: String(s.id) }));
        }
        if (rsRes && Array.isArray(rsRes.reservations)) {
          cache.reservas = rsRes.reservations.map(mapReservationFromApi).filter(Boolean);
        }
        if (usRes && Array.isArray(usRes.data)) {
          cache.usuarios = usRes.data.map(mapUserFromApi).filter(Boolean);
        }
        if (cfRes && cfRes.data) {
          const d = cfRes.data;
          cache.configuracion.diasSemana = { dias: Array.isArray(d.diasSemana) ? d.diasSemana : [] };
          cache.configuracion.parametros = { ...d };
          cache.configuracion.integraciones = {
            webhookUrl: d.webhookUrl || '',
            webhookGoogleSheetsUrl: d.webhookUrl || '',
            smtpActivo: true,
            proveedor: 'Node.js SMTP + MariaDB'
          };
        }
        if (exRes && Array.isArray(exRes.data)) {
          cache.excepciones = exRes.data.map(e => ({ ...e, id: String(e.id) }));
        }
        if (liveRes && Array.isArray(liveRes.locks)) {
          cache.bloqueos_temporales = liveRes.locks.map(l => ({
            ...l,
            id: String(l.spaceId || l.id || l.spaceCode)
          }));
        } else {
          cache.bloqueos_temporales = [];
        }

        initialLoadDone = true;
        emitAll();
      } catch (err) {
        if (!silent) console.error('[Bridge refreshAll]', err);
      } finally {
        refreshPromise = null;
      }
    })();
    return refreshPromise;
  }

  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(() => refreshAll(true), POLL_INTERVAL_MS);
  }

  function cleanForWrite(obj) {
    if (!obj || typeof obj !== 'object') return {};
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v && typeof v === 'object' && v.__isFieldValue === 'serverTimestamp') {
        out[k] = new Date().toISOString();
      } else if (v && typeof v === 'object' && v.__isFieldValue === 'delete') {
        out[k] = null;
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  async function writeDoc(coll, id, rawData, isMerge = false) {
    const data = cleanForWrite(rawData);
    const api = window.apiClient;
    let res = { status: 'success' };

    if (coll === 'reservas') {
      const existing = cache.reservas.find(r => String(r.id) === String(id) || String(r.code) === String(id));
      if (!existing && !isMerge) {
        res = await api.createReservation({
          ...data,
          carpoolingCompaneros: data.carpoolingCompaneros || data.acompanantesCarpooling || []
        });
      } else if (data.status === 'cancelled') {
        res = await api.cancelReservation(id, data);
      } else if (data.liberadoAnticipado === true) {
        res = await api.releaseReservationEarly(id);
      } else if (data.gateConfirmed === true && data.vehicleExited !== true) {
        res = await api.confirmGateEntry(id);
      } else if (data.vehicleExited === true) {
        res = await api.confirmGateExit(id, data);
      } else {
        res = await api.updateReservation(id, data);
      }
    } else if (coll === 'espacios') {
      const existing = cache.espacios.find(s => String(s.id) === String(id));
      if (!existing) {
        res = await api.createSpace(data);
      } else if (Object.keys(data).length === 1 && data.inMaintenance !== undefined) {
        res = await api.toggleSpaceMaintenance(String(id).replace('sp-', ''), data.inMaintenance);
      } else {
        res = await api.updateSpace(id, data);
      }
    } else if (coll === 'usuarios') {
      const payload = {
        name: data.nombre !== undefined ? data.nombre : data.name,
        email: data.email,
        identificacion: data.identificacion,
        role: data.rol !== undefined ? data.rol : data.role,
        vehiclePlate: data.vehiculoPlaca !== undefined ? data.vehiculoPlaca : data.vehiclePlate,
        vehicleModel: data.vehiculoModelo !== undefined ? data.vehiculoModelo : data.vehicleModel,
        deduccionPlanillaVerificada: data.deduccionPlanillaVerificada
      };
      // Strip undefined keys
      Object.keys(payload).forEach(k => payload[k] === undefined && delete payload[k]);
      if (data.eliminado !== undefined) {
        await api.toggleDeleteUser(id, data.eliminado).catch(() => {});
      }
      if (data.bloqueado !== undefined) {
        await api.toggleBlockUser(id, data.bloqueado, data.motivoBloqueo || null).catch(() => {});
      }
      if (Object.keys(payload).length > 0 || data.loginPorTokenHabilitado !== undefined) {
        const myId = (fakeAuth && fakeAuth.currentUser && String(fakeAuth.currentUser.uid || fakeAuth.currentUser.id || ''))
          || (window.usuarioActual && String(window.usuarioActual.id || window.usuarioActual.uid || ''));
        if (myId && String(id) === myId && !data.rol && !data.role) {
          if (data.loginPorTokenHabilitado !== undefined) {
            payload.loginPorTokenHabilitado = Boolean(data.loginPorTokenHabilitado);
          }
          res = await api.updateProfile(payload);
        } else {
          // Nunca enviar loginPorTokenHabilitado a updateUserAdmin (privacidad estricta del usuario)
          res = await api.updateUserAdmin(id, payload);
        }
      }
    } else if (coll === 'configuracion') {
      if (id === 'diasSemana') {
        res = await api.updateConfig({ diasSemana: data.dias || data });
      } else if (id === 'parametros') {
        res = await api.updateConfig(data);
      } else if (id === 'integraciones') {
        res = await api.updateConfig({ webhookUrl: data.webhookUrl || '' });
      }
    } else if (coll === 'excepciones') {
      res = await api.createException(data);
    } else if (coll === 'bloqueos_temporales') {
      res = await api.lockSpace(id, data);
    }

    // Disparar refresco rápido en background
    setTimeout(() => refreshAll(true), 120);
    return res;
  }

  async function deleteDoc(coll, id) {
    const api = window.apiClient;
    let res = { status: 'success' };
    if (coll === 'reservas') {
      res = await api.cancelReservation(id, { motivoCancelacion: 'Eliminada desde interfaz' });
    } else if (coll === 'espacios') {
      res = await api.deleteSpace(id);
    } else if (coll === 'excepciones') {
      res = await api.deleteException(id);
    } else if (coll === 'bloqueos_temporales') {
      res = await api.unlockSpace(id);
    }
    setTimeout(() => refreshAll(true), 120);
    return res;
  }

  function makeDocRef(coll, id) {
    const docId = id ? String(id) : `tmp-${Date.now()}`;
    return {
      id: docId,
      get: async () => {
        if (!initialLoadDone) await refreshAll(true);
        if (coll === 'configuracion') {
          return makeDocSnapshot(docId, cache.configuracion[docId] || null, coll);
        }
        const arr = cache[coll] || [];
        const found = arr.find(x => String(x.id) === docId || (coll === 'reservas' && String(x.code) === docId));
        return makeDocSnapshot(docId, found || null, coll);
      },
      set: async (data, opts) => writeDoc(coll, docId, data, !!(opts && opts.merge)),
      update: async (data) => writeDoc(coll, docId, data, true),
      delete: async () => deleteDoc(coll, docId),
      onSnapshot: (cb) => {
        const key = `${coll}/${docId}`;
        const set = getListenerSet(key);
        set.add(cb);
        if (initialLoadDone) {
          const val = coll === 'configuracion'
            ? cache.configuracion[docId]
            : (cache[coll] || []).find(x => String(x.id) === docId);
          setTimeout(() => cb(makeDocSnapshot(docId, val || null, coll)), 0);
        } else {
          refreshAll(true);
        }
        startPolling();
        return () => set.delete(cb);
      }
    };
  }

  function applyFilters(arr, filters) {
    return arr.filter(item => {
      for (const [field, op, val] of filters) {
        const cur = item[field];
        if (op === '==') {
          if (String(cur || '').toLowerCase() !== String(val || '').toLowerCase()) return false;
        } else if (op === '!=') {
          if (cur === val) return false;
        }
      }
      return true;
    });
  }

  function makeQuery(coll, filters = [], maxLimit = null) {
    const q = {
      where: (field, op, val) => makeQuery(coll, [...filters, [field, op, val]], maxLimit),
      limit: (n) => makeQuery(coll, filters, n),
      orderBy: () => q,
      get: async () => {
        if (!initialLoadDone) await refreshAll(true);
        let list = applyFilters(cache[coll] || [], filters);
        if (maxLimit && list.length > maxLimit) list = list.slice(0, maxLimit);
        return makeQuerySnapshot(list, coll);
      },
      onSnapshot: (cb) => {
        const set = getListenerSet(coll);
        set.add(cb);
        if (initialLoadDone) {
          setTimeout(() => cb(makeQuerySnapshot(applyFilters(cache[coll] || [], filters), coll)), 0);
        } else {
          refreshAll(true);
        }
        startPolling();
        return () => set.delete(cb);
      }
    };
    return q;
  }

  function makeCollectionRef(coll) {
    const base = makeQuery(coll);
    return {
      ...base,
      doc: (id) => makeDocRef(coll, id),
      add: async (data) => {
        const r = await writeDoc(coll, null, data, false);
        const newId = (r && (r.id || (r.data && r.data.id) || (r.reservation && r.reservation.id))) || `new-${Date.now()}`;
        return makeDocRef(coll, newId);
      }
    };
  }

  // ---- Auth compatibility layer backed by JWT / MariaDB ----
  let authStateListeners = [];
  function buildFirebaseUserShape(u) {
    if (!u) return null;
    const id = String(u.id || u.uid || '');
    return {
      uid: id,
      id,
      email: u.email || '',
      displayName: u.name || u.nombre || '',
      photoURL: null,
      raw: u
    };
  }

  function notifyAuthListeners(userShape) {
    authStateListeners.forEach(cb => {
      try { cb(userShape); } catch (e) { console.warn('[Bridge auth listener]', e); }
    });
  }

  const fakeDb = {
    collection: (name) => makeCollectionRef(name),
    batch: () => {
      const ops = [];
      return {
        set: (ref, data, opts) => ops.push(() => ref.set(data, opts)),
        update: (ref, data) => ops.push(() => ref.update(data)),
        delete: (ref) => ops.push(() => ref.delete()),
        commit: async () => { for (const op of ops) await op(); }
      };
    }
  };

  const fakeAuth = {
    currentUser: null,
    onAuthStateChanged: (cb) => {
      authStateListeners.push(cb);
      try {
        const savedToken = localStorage.getItem('token');
        const savedUser = localStorage.getItem('user');
        if (savedToken && savedUser) {
          const parsed = JSON.parse(savedUser);
          fakeAuth.currentUser = buildFirebaseUserShape(parsed);
          setTimeout(() => cb(fakeAuth.currentUser), 50);
        } else {
          setTimeout(() => cb(null), 50);
        }
      } catch (_) {
        setTimeout(() => cb(null), 50);
      }
      return () => { authStateListeners = authStateListeners.filter(x => x !== cb); };
    },
    signInWithEmailAndPassword: async (email, password) => {
      const res = await window.apiClient.login(email, password);
      if (res && res.status === 'success' && res.user) {
        const userShape = buildFirebaseUserShape(res.user);
        fakeAuth.currentUser = userShape;
        notifyAuthListeners(userShape);
        await refreshAll(true);
        return { user: userShape };
      }
      const err = new Error((res && res.message) || 'Credenciales inválidas');
      err.code = 'auth/invalid-credential';
      throw err;
    },
    createUserWithEmailAndPassword: async (email, password) => {
      const res = await window.apiClient.register({ name: email.split('@')[0], email, password });
      if (res && res.status === 'success') {
        return await fakeAuth.signInWithEmailAndPassword(email, password);
      }
      const err = new Error((res && res.message) || 'No se pudo crear el usuario');
      err.code = 'auth/email-already-in-use';
      throw err;
    },
    sendPasswordResetEmail: async (email) => {
      const res = await window.apiClient.forgotPassword(email);
      if (!res || res.status !== 'success') {
        throw new Error((res && res.message) || 'No se pudo enviar el correo de recuperación');
      }
      return true;
    },
    signOut: async () => {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      fakeAuth.currentUser = null;
      notifyAuthListeners(null);
    }
  };

  // Expose drop-in globals
  window.firebaseConfig = { nodeBackend: true, apiUrl: window.apiClient ? window.apiClient.API_URL : '/api' };
  window.isFirebaseConfigured = () => true;
  window.nodeRefreshAll = () => refreshAll(false);
  window.nodeBridgeCache = cache;
  window.nodeSetAuthenticatedUser = async (userObj) => {
    if (!userObj) return;
    const userShape = buildFirebaseUserShape(userObj);
    fakeAuth.currentUser = userShape;
    notifyAuthListeners(userShape);
    await refreshAll(true);
  };
  window.firebase = {
    apps: [{ name: 'node-mariadb' }],
    initializeApp: () => ({ name: 'node-mariadb' }),
    firestore: Object.assign(() => fakeDb, {
      FieldValue: {
        serverTimestamp: () => ({ __isFieldValue: 'serverTimestamp' }),
        delete: () => ({ __isFieldValue: 'delete' })
      }
    }),
    auth: Object.assign(() => fakeAuth, {
      GoogleAuthProvider: function () { this.setCustomParameters = () => {}; }
    })
  };

  // Kick off initial data load immediately
  window.addEventListener('DOMContentLoaded', () => {
    refreshAll(true);
    startPolling();
  });
})();
