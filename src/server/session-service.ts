import type { Prisma, SigningSession, Signer, SessionDocument } from "@prisma/client";
import { db } from "@/lib/db";
import { generateSessionToken, generateShortCode } from "@/lib/crypto";
import { registrarAuditoria } from "@/lib/audit";
import {
  guardarDocumentoOriginal,
  eliminarDocumentoSesion as eliminarDocumentoStorage,
  eliminarImagenFirma,
  leerDocumentoSesion,
} from "@/lib/storage";
import { generarYGuardarDocumentosFirmados } from "@/server/documento-final-service";
import { completarActa, faltaHoraTermino, leerMarcadores } from "@/server/acta-service";
import type { ActualizarHorarioInput, CrearSesionInput } from "@/lib/validation";
import type {
  DocumentoSesionDto,
  FirmaResumenDto,
  SesionDetalleDto,
  SesionPublicaDto,
  SesionResumenDto,
} from "@/lib/types";

export class ReglaDeNegocioError extends Error {
  constructor(
    message: string,
    public readonly status: number = 409,
  ) {
    super(message);
    this.name = "ReglaDeNegocioError";
  }
}

function maskDocNumber(docNumber: string): string {
  if (docNumber.length <= 4) return docNumber;
  return `${docNumber.slice(0, 2)}${"•".repeat(docNumber.length - 4)}${docNumber.slice(-2)}`;
}

function toFirmaDto(firma: Signer): FirmaResumenDto {
  return {
    id: firma.id,
    docType: firma.docType,
    docNumberMasked: maskDocNumber(firma.docNumber),
    displayName: firma.displayName,
    entidad: firma.entidad,
    repNombre: firma.repNombre,
    cargo: firma.cargo,
    verified: firma.verified,
    signMethod: firma.signMethod,
    signedAt: firma.signedAt.toISOString(),
    imageUrl: `/api/firmas/${firma.imagePath}`,
    imageSha256: firma.imageSha256,
  };
}

function toDocumentoDto(doc: SessionDocument): DocumentoSesionDto {
  return {
    id: doc.id,
    sessionId: doc.sessionId,
    originalName: doc.originalName,
    originalPath: doc.originalPath,
    completedPath: doc.completedPath,
    marcadores: leerMarcadores(doc.marcadores),
    signedPath: doc.signedPath,
    orden: doc.orden,
    createdAt: doc.createdAt.toISOString(),
  };
}

function toResumenDto(
  sesion: SigningSession & { _count: { signers: number } },
): SesionResumenDto {
  return {
    id: sesion.id,
    code: sesion.code,
    asunto: sesion.asunto,
    expediente: sesion.expediente,
    fechaAudiencia: sesion.fechaAudiencia.toISOString(),
    fechaLeyendaConformidad: sesion.fechaLeyendaConformidad?.toISOString() ?? null,
    horaTermino: sesion.horaTermino?.toISOString() ?? null,
    sede: sesion.sede,
    modalidad: sesion.modalidad,
    status: sesion.status,
    totalFirmas: sesion._count.signers,
    createdAt: sesion.createdAt.toISOString(),
    closedAt: sesion.closedAt?.toISOString() ?? null,
  };
}

export async function crearSesion(
  input: CrearSesionInput,
  actor: { id: string; ip: string; userAgent: string },
): Promise<SesionResumenDto> {
  const sesion = await db.signingSession.create({
    data: {
      ...input,
      sede: "",
      fechaLeyendaConformidad: input.fechaLeyendaConformidad ?? input.fechaAudiencia,
      code: generateShortCode(),
      token: generateSessionToken(),
      createdById: actor.id,
    },
    include: { _count: { select: { signers: true } } },
  });

  await registrarAuditoria({
    actorType: "USER",
    userId: actor.id,
    action: "SESSION_CREATED",
    entityType: "SigningSession",
    entityId: sesion.id,
    ip: actor.ip,
    userAgent: actor.userAgent,
    metadata: { code: sesion.code, expediente: sesion.expediente },
  });

  return toResumenDto(sesion);
}

export async function listarSesiones(): Promise<SesionResumenDto[]> {
  const sesiones = await db.signingSession.findMany({
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { signers: true } } },
  });
  return sesiones.map(toResumenDto);
}

export async function obtenerDetalleSesion(
  id: string,
): Promise<SesionDetalleDto | null> {
  const sesion = await db.signingSession.findUnique({
    where: { id },
    include: {
      _count: { select: { signers: true } },
      createdBy: { select: { nombre: true } },
      closedBy: { select: { nombre: true } },
      signers: { orderBy: { signedAt: "asc" } },
      documents: { orderBy: { orden: "asc" } },
    },
  });
  if (!sesion) return null;

  return {
    ...toResumenDto(sesion),
    token: sesion.token,
    closedAt: sesion.closedAt?.toISOString() ?? null,
    closedByNombre: sesion.closedBy?.nombre ?? null,
    createdByNombre: sesion.createdBy.nombre,
    documentos: sesion.documents.map(toDocumentoDto),
    firmas: sesion.signers.map(toFirmaDto),
  };
}

/**
 * Cierra la sesión de firmas. Irreversible: a partir de aquí el backend
 * rechaza cualquier firma nueva (la regla vive en signer-service dentro
 * de la misma transacción, no solo en la UI).
 */
export async function cerrarSesion(
  id: string,
  actor: { id: string; ip: string; userAgent: string },
): Promise<void> {
  await db.$transaction(async (tx) => {
    // SELECT ... FOR UPDATE: serializa el cierre frente a guardarFirma()
    // (que toma el mismo lock), evitando que se persista una firma
    // concurrente con signedAt posterior a closedAt.
    const filas = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT id, status FROM signing_sessions WHERE id = ${id} FOR UPDATE
    `;
    const sesion = filas[0];
    if (!sesion) throw new ReglaDeNegocioError("La sesión no existe.", 404);
    if (sesion.status === "CLOSED") {
      throw new ReglaDeNegocioError("La sesión de firmas ya fue cerrada.");
    }
    await tx.signingSession.update({
      where: { id },
      data: { status: "CLOSED", closedById: actor.id, closedAt: new Date() },
    });
  });

  // Generamos y persistimos el documento final con las firmas. Esto ocurre
  // fuera de la transacción para no bloquear la sesión mientras se renderiza
  // el PDF; si falla, el cierre ya está hecho y se puede reintentar desde la UI.
  try {
    await generarYGuardarDocumentosFirmados(id);
  } catch (error) {
    console.error(`[cerrarSesion] No se pudieron generar los documentos finales para ${id}:`, error);
  }

  await registrarAuditoria({
    actorType: "USER",
    userId: actor.id,
    action: "SESSION_CLOSED",
    entityType: "SigningSession",
    entityId: id,
    ip: actor.ip,
    userAgent: actor.userAgent,
  });
}

export async function obtenerSesionPublicaPorToken(
  token: string,
): Promise<(SesionPublicaDto & { id: string }) | null> {
  const sesion = await db.signingSession.findUnique({
    where: { token },
    include: { documents: { orderBy: { orden: "asc" } } },
  });
  if (!sesion) return null;
  return {
    id: sesion.id,
    code: sesion.code,
    asunto: sesion.asunto,
    expediente: sesion.expediente,
    fechaAudiencia: sesion.fechaAudiencia.toISOString(),
    sede: sesion.sede,
    modalidad: sesion.modalidad,
    status: sesion.status,
    firmasHabilitadas: !faltaHoraTermino(sesion.documents),
    documentos: sesion.documents.map(toDocumentoDto),
  };
}

/** Resuelve un código corto ingresado a mano al token de la URL de firma. */
export async function resolverCodigoCorto(
  code: string,
): Promise<{ token: string; status: "OPEN" | "CLOSED" } | null> {
  const sesion = await db.signingSession.findUnique({
    where: { code: code.trim().toUpperCase() },
    select: { token: true, status: true },
  });
  return sesion;
}

export interface ActividadRecienteDto {
  id: string;
  displayName: string;
  sessionId: string;
  sessionCode: string;
  asunto: string;
  verified: boolean;
  signedAt: string; // ISO
}

/** Últimas firmas registradas en cualquier sesión (para el panel). */
export async function listarActividadReciente(
  limite = 6,
): Promise<ActividadRecienteDto[]> {
  const firmas = await db.signer.findMany({
    orderBy: { signedAt: "desc" },
    take: limite,
    include: {
      session: { select: { id: true, code: true, asunto: true } },
    },
  });
  return firmas.map((firma) => ({
    id: firma.id,
    displayName: firma.displayName,
    sessionId: firma.session.id,
    sessionCode: firma.session.code,
    asunto: firma.session.asunto,
    verified: firma.verified,
    signedAt: firma.signedAt.toISOString(),
  }));
}

/** Datos completos para la planilla PDF (server-only). */
export async function obtenerSesionParaPlanilla(id: string): Promise<
  | (SigningSession & {
      signers: Signer[];
    })
  | null
> {
  return db.signingSession.findUnique({
    where: { id },
    include: { signers: { orderBy: { signedAt: "asc" } } },
  });
}

/**
 * Sube uno o más documentos PDF a una sesión abierta.
 */
export async function subirDocumentosSesion(
  sessionId: string,
  archivos: Array<{ nombre: string; buffer: Buffer }>,
): Promise<DocumentoSesionDto[]> {
  if (archivos.length === 0) return [];

  const sesion = await db.signingSession.findUnique({
    where: { id: sessionId },
    select: { status: true, fechaAudiencia: true, horaTermino: true },
  });
  if (!sesion) throw new ReglaDeNegocioError("La sesión no existe.", 404);
  if (sesion.status === "CLOSED") {
    throw new ReglaDeNegocioError("No se pueden subir documentos a una sesión cerrada.", 409);
  }

  const ultimo = await db.sessionDocument.findFirst({
    where: { sessionId },
    orderBy: { orden: "desc" },
    select: { orden: true },
  });
  let orden = (ultimo?.orden ?? -1) + 1;

  const resultados: DocumentoSesionDto[] = [];

  for (const archivo of archivos) {
    const docId = crypto.randomUUID();
    const stored = await guardarDocumentoOriginal(sessionId, docId, archivo.buffer, archivo.nombre);
    const acta = await completarActa(sessionId, docId, archivo.buffer, sesion);
    const doc = await db.sessionDocument.create({
      data: {
        ...acta,
        id: docId,
        sessionId,
        originalName: archivo.nombre,
        originalPath: stored.relativePath,
        orden,
      },
    });
    resultados.push(toDocumentoDto(doc));
    orden++;
  }

  return resultados;
}

/**
 * Elimina un documento de una sesión abierta, incluyendo sus archivos
 * originales y firmados si existen.
 */
export async function eliminarDocumentoSesion(
  sessionId: string,
  docId: string,
): Promise<void> {
  const sesion = await db.signingSession.findUnique({
    where: { id: sessionId },
    select: { status: true },
  });
  if (!sesion) throw new ReglaDeNegocioError("La sesión no existe.", 404);
  if (sesion.status === "CLOSED") {
    throw new ReglaDeNegocioError("No se pueden eliminar documentos de una sesión cerrada.", 409);
  }

  const doc = await db.sessionDocument.findFirst({
    where: { id: docId, sessionId },
  });
  if (!doc) throw new ReglaDeNegocioError("El documento no existe.", 404);

  await eliminarDocumentoStorage(doc.originalPath);
  await eliminarDocumentoStorage(doc.completedPath);
  await eliminarDocumentoStorage(doc.signedPath);
  await db.sessionDocument.delete({ where: { id: docId } });
}

/**
 * Elimina una firma de la sesión (p. ej. firmas malintencionadas o de
 * personas ajenas a la audiencia) para que no aparezca en el PDF.
 *
 * Funciona con la sesión abierta o cerrada. Si está cerrada, se regeneran
 * los documentos firmados. Los datos del firmante quedan en la auditoría
 * (SIGNATURE_DELETED) como evidencia de quién eliminó qué.
 */
export async function eliminarFirmaSesion(
  sessionId: string,
  firmaId: string,
  actor: { id: string; ip: string; userAgent: string },
): Promise<void> {
  const { firma, status } = await db.$transaction(async (tx) => {
    // Mismo lock que guardarFirma()/cerrarSesion() para serializar con ellos.
    const filas = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT id, status FROM signing_sessions WHERE id = ${sessionId} FOR UPDATE
    `;
    const sesion = filas[0];
    if (!sesion) throw new ReglaDeNegocioError("La sesión no existe.", 404);

    const encontrada = await tx.signer.findFirst({ where: { id: firmaId, sessionId } });
    if (!encontrada) throw new ReglaDeNegocioError("La firma no existe.", 404);

    await tx.signer.delete({ where: { id: firmaId } });
    return { firma: encontrada, status: sesion.status };
  });

  await eliminarImagenFirma(firma.imagePath).catch((error: unknown) => {
    console.error(`[eliminarFirmaSesion] No se pudo borrar la imagen ${firma.imagePath}:`, error);
  });

  await registrarAuditoria({
    actorType: "USER",
    userId: actor.id,
    action: "SIGNATURE_DELETED",
    entityType: "Signer",
    entityId: firma.id,
    ip: actor.ip,
    userAgent: actor.userAgent,
    metadata: {
      sessionId,
      docType: firma.docType,
      docNumber: firma.docNumber,
      displayName: firma.displayName,
      cargo: firma.cargo,
      signedAt: firma.signedAt.toISOString(),
      sha256: firma.imageSha256,
      sessionStatus: status,
    },
  });

  if (status === "CLOSED") {
    try {
      await generarYGuardarDocumentosFirmados(sessionId);
    } catch (error) {
      console.error(`[eliminarFirmaSesion] Error regenerando PDFs para ${sessionId}:`, error);
      throw new ReglaDeNegocioError(
        "Se eliminó la firma, pero no se pudieron regenerar los documentos firmados. Intente nuevamente.",
        500,
      );
    }
  }
}

/**
 * Corrige la hora de inicio o registra la de término, y vuelve a completar las
 * actas con esos datos. Con firmas ya registradas el contenido del acta no
 * puede cambiar: solo se admite la hora de término que aún estuviera vacía
 * (p. ej. un documento adjuntado después de las primeras firmas).
 */
export async function actualizarHorarioSesion(
  id: string,
  input: ActualizarHorarioInput,
  actor: { id: string; ip: string; userAgent: string },
): Promise<void> {
  const { obsoletos, antes, despues } = await db.$transaction(
    async (tx) => {
      // Mismo lock que guardarFirma(): nadie firma mientras cambia el acta.
      await tx.$queryRaw`SELECT id FROM signing_sessions WHERE id = ${id} FOR UPDATE`;
      const sesion = await tx.signingSession.findUnique({
        where: { id },
        include: { documents: true, _count: { select: { signers: true } } },
      });
      if (!sesion) throw new ReglaDeNegocioError("La sesión no existe.", 404);
      if (sesion.status === "CLOSED") {
        throw new ReglaDeNegocioError("La sesión está cerrada: el horario del acta ya no se puede cambiar.");
      }
      if (sesion._count.signers > 0 && (input.fechaAudiencia || sesion.horaTermino)) {
        throw new ReglaDeNegocioError(
          "Ya hay firmas registradas: el horario del acta no se puede cambiar.",
        );
      }

      const fechaAudiencia = input.fechaAudiencia ?? sesion.fechaAudiencia;
      const horaTermino = input.horaTermino ?? sesion.horaTermino;
      if (horaTermino && horaTermino <= fechaAudiencia) {
        throw new ReglaDeNegocioError(
          "La hora de término debe ser posterior a la hora de inicio.",
          400,
        );
      }

      // Si la leyenda usaba la fecha de la audiencia por defecto, la acompaña.
      const leyendaPorDefecto =
        sesion.fechaLeyendaConformidad?.getTime() === sesion.fechaAudiencia.getTime();
      await tx.signingSession.update({
        where: { id },
        data: {
          fechaAudiencia,
          horaTermino,
          ...(leyendaPorDefecto ? { fechaLeyendaConformidad: fechaAudiencia } : {}),
        },
      });

      const anteriores: string[] = [];
      for (const doc of sesion.documents) {
        // Lo ya firmado no se toca: solo se completa el acta que espera el término.
        if (sesion._count.signers > 0 && !faltaHoraTermino([doc])) continue;
        const original = await leerDocumentoSesion(doc.originalPath);
        const acta = await completarActa(id, doc.id, original, { fechaAudiencia, horaTermino });
        await tx.sessionDocument.update({ where: { id: doc.id }, data: acta });
        if (doc.completedPath) anteriores.push(doc.completedPath);
      }
      return {
        obsoletos: anteriores,
        antes: { fechaAudiencia: sesion.fechaAudiencia, horaTermino: sesion.horaTermino },
        despues: { fechaAudiencia, horaTermino },
      };
    },
    { timeout: 30_000 },
  );

  for (const ruta of obsoletos) {
    await eliminarDocumentoStorage(ruta).catch((error: unknown) => {
      console.error(`[actualizarHorarioSesion] No se pudo borrar ${ruta}:`, error);
    });
  }

  await registrarAuditoria({
    actorType: "USER",
    userId: actor.id,
    action: "SESSION_SCHEDULE_UPDATED",
    entityType: "SigningSession",
    entityId: id,
    ip: actor.ip,
    userAgent: actor.userAgent,
    metadata: {
      antes: {
        inicio: antes.fechaAudiencia.toISOString(),
        termino: antes.horaTermino?.toISOString() ?? null,
      },
      despues: {
        inicio: despues.fechaAudiencia.toISOString(),
        termino: despues.horaTermino?.toISOString() ?? null,
      },
    },
  });
}

export async function actualizarFechaLeyendaConformidad(
  id: string,
  fecha: Date,
): Promise<SesionDetalleDto> {
  const actual = await db.signingSession.findUnique({
    where: { id },
    select: { status: true },
  });
  if (!actual) throw new ReglaDeNegocioError("La sesión no existe.", 404);

  await db.signingSession.update({
    where: { id },
    data: { fechaLeyendaConformidad: fecha },
  });

  // Si el acta ya fue cerrada, los PDFs firmados deben regenerarse con la
  // nueva fecha para que la leyenda coincida con el documento final.
  if (actual.status === "CLOSED") {
    try {
      await generarYGuardarDocumentosFirmados(id);
    } catch (error) {
      console.error(`[actualizarFechaLeyendaConformidad] Error regenerando PDFs para ${id}:`, error);
      throw new ReglaDeNegocioError(
        "Se actualizó la fecha, pero no se pudieron regenerar los documentos firmados. Intente nuevamente.",
        500,
      );
    }
  }

  const sesion = await db.signingSession.findUnique({
    where: { id },
    include: {
      _count: { select: { signers: true } },
      createdBy: { select: { nombre: true } },
      closedBy: { select: { nombre: true } },
      signers: { orderBy: { signedAt: "asc" } },
      documents: { orderBy: { orden: "asc" } },
    },
  });
  if (!sesion) throw new ReglaDeNegocioError("La sesión no existe.", 404);

  return {
    ...toResumenDto(sesion),
    token: sesion.token,
    closedAt: sesion.closedAt?.toISOString() ?? null,
    closedByNombre: sesion.closedBy?.nombre ?? null,
    createdByNombre: sesion.createdBy.nombre,
    documentos: sesion.documents.map(toDocumentoDto),
    firmas: sesion.signers.map(toFirmaDto),
  };
}

/**
 * Conservado para compatibilidad con el endpoint PATCH existente.
 * Ahora sube un nuevo documento en lugar de reemplazar el único.
 */
export async function actualizarDocumentoSesion(
  sessionId: string,
  pdfBuffer: Buffer,
  nombre = "documento.pdf",
): Promise<DocumentoSesionDto> {
  const docs = await subirDocumentosSesion(sessionId, [{ nombre, buffer: pdfBuffer }]);
  return docs[0];
}

export type { Prisma };
