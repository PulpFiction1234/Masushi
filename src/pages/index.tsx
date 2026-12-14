"use client";

import { useState } from "react";
import Head from "next/head";
import dynamic from "next/dynamic";

import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ProductSection from "@/components/ProductSection";
import ProductSectionPromo from "@/components/ProductSectionPromo";
import Seo from "@/components/Seo";
import LocalBusinessJsonLd, { AggregateRatingSchema } from "@/components/LocalBusinessJsonLd";
import BirthdayReminderModal from "@/components/BirthdayReminderModal";
import { useBirthdayReminder } from "@/hooks/useBirthdayReminder";
import { getOpeningHoursSchema } from "@/utils/getOpeningHoursSchema";

const HeroCarousel = dynamic(() => import("@/components/HeroCarousel"));
const CarritoPanel = dynamic(() => import("@/components/CarritoPanel"), {
  ssr: false,
  loading: () => <div className="p-4 text-white">Cargando carrito...</div>,
});

const ORIGIN = process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL || "";
const ogImage = ORIGIN ? `${ORIGIN}/images/hero-promo.webp` : "/images/hero-promo.webp";
const openingHoursSchema = getOpeningHoursSchema();
const myAggregateRating: AggregateRatingSchema = {
  "@type": "AggregateRating",
  ratingValue: "4.5",
  reviewCount: "228",
};

export default function Home() {
  const [isCartOpen, setIsCartOpen] = useState(false);
  const {
    isOpen: birthdayReminderOpen,
    profile: birthdayProfile,
    dismissForSession: dismissBirthdayReminder,
    dismissForever: dismissBirthdayReminderForever,
  } = useBirthdayReminder();

  return (
    <div className="bg-black text-white">
      <Seo
        title="Sushi Delivery | Masushi Ciudad del Este "
        description="Sushi fresco y de calidad. Delivery en Puente Alto (Ciudad del Este, El Alba, Dehesa de la Viña y Camilo Henríquez) y retiro en tienda. Promos, hot rolls y handrolls."
        canonicalPath="/"
        image={ogImage}
      />

      {ORIGIN && (
        <Head>
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{
              __html: JSON.stringify({
                "@context": "https://schema.org",
                "@type": "WebSite",
                name: "Masushi",
                url: ORIGIN,
                potentialAction: {
                  "@type": "SearchAction",
                  target: `${ORIGIN}/menu?search={search_term_string}`,
                  "query-input": "required name=search_term_string",
                },
              }),
            }}
          />
        </Head>
      )}

      {ORIGIN && (
        <LocalBusinessJsonLd
          name="Masushi"
          url={ORIGIN}
          telephone="+56227557931"
          image={`${ORIGIN}/images/logo-masushi.webp`}
          streetAddress="Av. Parque del Este 4400"
          addressLocality="ciudad del este, Puente Alto"
          addressRegion="Región Metropolitana"
          postalCode="8150000"
          sameAs={[
            "https://www.instagram.com/masushiciudaddeleste",
            "https://www.instagram.com/mazushiciudaddeleste",
            "https://www.facebook.com/masushiltda",
            "https://www.facebook.com/mazushiltda",
            "https://wa.me/56940873865",
          ]}
          alternateNames={[
            "Mazushi",
            "Ma Sushi",
            "Masushi Puente Alto",
            "sushi Puente Alto",
            "sushi ciudad del este",
            "sushi el alba",
            "sushi dehesa de la viña",
            "sushi camilo henríquez",
          ]}
          serviceAreas={[
            "Puente Alto",
            "Ciudad del Este",
            "El Alba",
            "Dehesa de la Viña",
            "Camilo Henríquez",
          ]}
          menuUrl={`${ORIGIN}/menu`}
          priceRange="$$"
          acceptsReservations={false}
          openingHoursSpecification={openingHoursSchema}
          aggregateRating={myAggregateRating}
        />
      )}

      <Navbar />
      <BirthdayReminderModal
        open={birthdayReminderOpen}
        onClose={dismissBirthdayReminder}
        onNeverShow={dismissBirthdayReminderForever}
        profileName={birthdayProfile?.full_name}
      />

      <HeroCarousel intervalMs={9000} />
      <ProductSection
        title="Top Rolls"
        productIds={[4, 21, 50, 69]}
        linkBase="/menu?producto="
      />
      <ProductSectionPromo
        title="Promociones"
        productIds={[200, 201, 202, 203, 204]}
        linkBase="/menu?producto="
      />

      <CarritoPanel open={isCartOpen} onClose={() => setIsCartOpen(false)} />
      <Footer />
    </div>
  );
}
