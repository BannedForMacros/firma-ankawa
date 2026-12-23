/**
 * DTOs compartidos entre server y client. No importar Prisma aquí:
 * estos tipos viajan a componentes cliente.
 */

export type RolUsuario = "ADMIN" | "OPERADOR";
export type EstadoSesion = "OPEN" | "CLOSED";
export type TipoDocumento = "DNI" | "RUC";
export type MetodoFirma = "DRAWN" | "UPLOADED";
export type ModalidadAudiencia = "PRESENCIAL" | "VIRTUAL" | "MIXTA";

export interface SesionResumenDto {
  id: string;
  code: string;
  asunto: string;
  expediente: string;
  fechaAudiencia: string; // ISO
  fechaLeyendaConformidad: string | null; // ISO
  horaTermino: string | null; // ISO
  sede: string;
  modalidad: ModalidadAudiencia;
  status: EstadoSesion;
  totalFirmas: number;
  createdAt: string; // ISO
  closedAt: string | null; // ISO
}

export interface FirmaResumenDto {
  id: string;
  docType: TipoDocumento;
  docNumberMasked: string;
  displayName: string;
  entidad: string | null;
  repNombre: string | null;
  cargo: string;
  verified: boolean;
  signMethod: MetodoFirma;
  signedAt: string; // ISO
  /** URL autenticada de la miniatura: /api/firmas/{sessionId}/{fileName} */
  imageUrl: string;
  imageSha256: string;
}

/** Espacio "XX" detectado en el acta y qué pasó con él. */
export interface MarcadorActaDto {
  /** Inicio o término de la audiencia; null si no se pudo determinar. */
  tipo: "INICIO" | "TERMINO" | null;
  estado:
    | "COMPLETADO"
    /** El acta pide la hora de término y aún no se registró. */
    | "FALTA_TERMINO"
    /** El día, mes o año escrito en el acta no es el de la sesión. */
    | "FECHA_NO_COINCIDE"
    /** Hay un "XX" que no se supo completar. */
    | "SIN_RECONOCER"
    /** No se pudo leer el texto del PDF (p. ej. un escaneo). */
    | "SIN_TEXTO";
  /** Texto colocado, p. ej. "17:00 horas del 22 de diciembre de 2026". */
  valor: string | null;
}

export interface DocumentoSesionDto {
  id: string;
  sessionId: string;
  originalName: string;
  originalPath: string;
  /** Copia del original con las horas y fechas "XX" ya completadas. */
  completedPath: string | null;
  marcadores: MarcadorActaDto[];
  signedPath: string | null;
  orden: number;
  createdAt: string; // ISO
}

export interface SesionDetalleDto extends SesionResumenDto {
  token: string;
  closedAt: string | null;
  closedByNombre: string | null;
  createdByNombre: string;
  documentos: DocumentoSesionDto[];
  firmas: FirmaResumenDto[];
}

/** Lo que ve el firmante público (sin datos internos). */
export interface SesionPublicaDto {
  code: string;
  asunto: string;
  expediente: string;
  fechaAudiencia: string; // ISO
  sede: string;
  modalidad: ModalidadAudiencia;
  status: EstadoSesion;
  /** false mientras el acta espere la hora de término. */
  firmasHabilitadas: boolean;
  documentos: DocumentoSesionDto[];
}

export interface IdentidadDniDto {
  tipo: "DNI";
  numero: string;
  nombreCompleto: string;
  verificado: true;
}

export interface IdentidadRucDto {
  tipo: "RUC";
  numero: string;
  razonSocial: string;
  estado: string;
  condicion: string;
  direccion: string | null;
  verificado: true;
  /** true si estado=ACTIVO y condicion=HABIDO */
  habilitado: boolean;
}

export type IdentidadDto = IdentidadDniDto | IdentidadRucDto;

export interface CatalogoItemDto {
  id: string;
  nombre: string;
  orden: number;
  activo: boolean;
}

/** Envoltura estándar de error de las rutas API. */
export interface ApiError {
  error: string;
}
