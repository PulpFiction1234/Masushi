import Head from "next/head";
import Image from "next/image";
import { FaTools, FaWhatsapp } from "react-icons/fa";

export default function Home() {
  return (
    <>
      <Head>
        <title>Masushi | Estamos realizando mejoras</title>
        <meta
          name="description"
          content="Estamos realizando mejoras en nuestro sitio. Mientras tanto, seguimos recibiendo pedidos por WhatsApp."
        />
      </Head>

      <main className="relative flex min-h-screen items-center justify-center overflow-hidden bg-gradient-to-b from-[#17120d] via-[#090909] to-[#090909] px-5 py-12 text-white">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-32 -top-32 h-96 w-96 rounded-full bg-[#D1933E]/10 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-40 -right-32 h-96 w-96 rounded-full bg-[#D1933E]/10 blur-3xl"
        />

        <section className="relative w-full max-w-xl rounded-3xl border border-white/10 bg-black/50 px-6 py-10 text-center shadow-2xl shadow-black/40 backdrop-blur sm:px-12 sm:py-14">
          <Image
            src="/images/logo-masushi.webp"
            alt="Masushi"
            width={240}
            height={80}
            priority
            className="mx-auto mb-10 h-auto w-48"
          />

          <div className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-full border border-[#D1933E]/30 bg-[#D1933E]/10 text-[#D1933E]">
            <FaTools className="text-xl" aria-hidden="true" />
          </div>

          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.3em] text-[#D1933E]">
            Estamos mejorando
          </p>
          <h1 className="text-3xl font-bold leading-tight sm:text-4xl">
            Estamos realizando mejoras
          </h1>
          <p className="mx-auto mt-5 max-w-md text-base leading-7 text-white/70 sm:text-lg">
            Estamos trabajando para ofrecerte una mejor experiencia. Mientras
            tanto, seguimos recibiendo pedidos por WhatsApp.
          </p>

          <a
            href="https://wa.me/56940873865?text=Hola%2C%20quiero%20hacer%20un%20pedido"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-8 inline-flex min-h-14 w-full items-center justify-center gap-3 rounded-xl bg-[#D1933E] px-6 py-4 font-bold text-black transition-colors hover:bg-[#e0a64f] focus:outline-none focus:ring-2 focus:ring-[#D1933E] focus:ring-offset-2 focus:ring-offset-[#111] sm:w-auto"
          >
            <FaWhatsapp className="text-xl" aria-hidden="true" />
            Hacer pedido por WhatsApp
          </a>

          <p className="mt-6 text-sm text-white/50">
            También puedes escribirnos al{" "}
            <a
              href="https://wa.me/56940873865"
              target="_blank"
              rel="noopener noreferrer"
              className="whitespace-nowrap text-white/80 underline decoration-[#D1933E]/60 underline-offset-4 hover:text-white"
            >
              +56 9 4087 3865
            </a>
          </p>
        </section>
      </main>
    </>
  );
}
