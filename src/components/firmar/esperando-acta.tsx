"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Clock } from "lucide-react";

const INTERVALO_MS = 5000;

/** Se muestra mientras el acta espera la hora de término; avanza sola al habilitarse. */
export function EsperandoActa() {
  const router = useRouter();

  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, INTERVALO_MS);
    return () => window.clearInterval(id);
  }, [router]);

  return (
    <section
      aria-labelledby="titulo-esperando-acta"
      className="flex flex-col items-center rounded-[var(--radius-brand)] bg-white px-6 py-10 text-center shadow-card sm:px-10"
    >
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-humo-200">
        <Clock className="h-8 w-8 text-ciruela-600" strokeWidth={1.5} aria-hidden="true" />
      </span>
      <h2
        id="titulo-esperando-acta"
        className="titulo-institucional mt-5 text-base text-ciruela-700"
      >
        Las firmas aún no están habilitadas
      </h2>
      <p className="mt-3 max-w-md text-sm leading-relaxed text-berenjena">
        Podrá firmar cuando concluya la audiencia y se registre la hora de término en el acta.
        Mantenga esta página abierta: se actualizará sola.
      </p>
    </section>
  );
}
