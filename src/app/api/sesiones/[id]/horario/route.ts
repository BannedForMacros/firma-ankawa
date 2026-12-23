import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/auth";
import { clientInfo } from "@/lib/request";
import { actualizarHorarioSchema } from "@/lib/validation";
import {
  actualizarHorarioSesion,
  obtenerDetalleSesion,
  ReglaDeNegocioError,
} from "@/server/session-service";

export const runtime = "nodejs";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function PATCH(
  req: NextRequest,
  { params }: RouteContext,
): Promise<NextResponse> {
  let user: Awaited<ReturnType<typeof requireUser>>;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  }

  const { id } = await params;
  const parsed = actualizarHorarioSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Datos inválidos." },
      { status: 400 },
    );
  }

  try {
    const { ip, userAgent } = clientInfo(req);
    await actualizarHorarioSesion(id, parsed.data, { id: user.id, ip, userAgent });
  } catch (error) {
    if (error instanceof ReglaDeNegocioError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error(`[horario PATCH] Error para sesión ${id}:`, error);
    return NextResponse.json(
      { error: "No se pudo guardar la hora. Intente nuevamente." },
      { status: 500 },
    );
  }

  return NextResponse.json({ sesion: await obtenerDetalleSesion(id) }, { status: 200 });
}
