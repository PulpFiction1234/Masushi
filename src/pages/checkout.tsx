"use client";
import React, { useMemo, useReducer, useEffect, useState, useCallback, useRef } from "react";
import { FaBirthdayCake, FaCheckCircle, FaSpinner, FaTrashAlt, FaGift, FaWhatsapp } from "react-icons/fa";
import dynamic from "next/dynamic";
import useSWR from "swr";
import { useCart } from "@/context/CartContext";
import { useUser } from "@supabase/auth-helpers-react";
import { useUserProfile, MAX_SAVED_ADDRESSES } from "@/context/UserContext";
import type { AddressRecord, AddressCoords } from "@/context/UserContext";
import Navbar from "@/components/Navbar";
import { useChristmasSeason } from "@/components/ChristmasDecorations";
import Seo from "@/components/Seo";
import { BIRTHDAY_COUPON_CODE, BIRTHDAY_DISCOUNT_PERCENT, getBirthdayWeekBounds, formatBirthdayWeekRange } from "@/utils/birthday";
import { MASUSHI_DAY_CODE, MASUSHI_DAY_PERCENT, isMasushiDayActive } from "@/utils/promos";
import type { BirthdayEligibility } from "@/types/birthday";
import { zonaRepartoLngLat } from "@/data/zonaReparto";

// THEME
const ACCENT_FROM = "from-[#93C021]";
const ACCENT_TO = "to-[#7fa01c]";
const DELIVERY_MIN_TOTAL = 10_000;
const DELIVERY_START_HOUR = 18;
const WEEKDAY_DELIVERY_MESSAGE = "Delivery lun-vie desde las 18:00 hrs (sábado horario completo).";

type SavedAddress = AddressRecord;

const coordsToLngLat = (coords?: AddressCoords | null): [number, number] | null => {
  if (!coords) return null;
  const { lng, lat } = coords;
  if (typeof lng === "number" && typeof lat === "number") {
    return [lng, lat];
  }
  return null;
};

const labelLooksLikeNumeroCasa = (value: string): boolean => {
  if (!value) return false;
  return REGEX_NUMERO_CALLE.test(value);
};

const extractNumeroCasa = (addr: SavedAddress): string => {
  if (!addr) return "";
  const coordsNumero = addr.coords && typeof addr.coords === "object" ? addr.coords.numeroCasa ?? null : null;
  if (coordsNumero && String(coordsNumero).trim()) return String(coordsNumero).trim();
  const metaVersion = addr.coords && typeof addr.coords === "object" ? addr.coords.metaVersion ?? null : null;
  const label = addr.label ?? "";
  if (!metaVersion && label && labelLooksLikeNumeroCasa(label)) {
    return label.trim();
  }
  return "";
};

const shortLabelFromSavedAddress = (addr: SavedAddress): string => {
  const base = toShortCLAddress(addr.address_text);
  const numero = extractNumeroCasa(addr);
  return numero ? `${base}, N° ${numero}` : base;
};

// Tipado del endpoint /api/status
type StatusApi = {
  timeZone: string;
  abierto: boolean;
  nextOpen: { ymd: string; hhmm: string; human: string } | null;
  nextClose: { ymd: string; hhmm: string; human: string } | null;
  generatedAt: string;
};

// SWR fetcher (fuerza no-cache y evita dedupe agresivo)
const fetcher = (url: string) =>
  fetch(`${url}?t=${Date.now()}`, { cache: "no-store" }).then((r) => r.json() as Promise<StatusApi>);

const polygonCoords = zonaRepartoLngLat;

import {
  fmt,
  toShortCLAddress,
  REGEX_NUMERO_CALLE,
  isValidChileanMobile,
  paymentLabel,
  CartItemLike,
  priceOf,
  codePartOf,
  infoWithTipo,
  nameWithTipo,
  checkoutReducer,
  initialCheckoutState,
  PRECIO_SOYA_EXTRA,
  PRECIO_TERIYAKI_EXTRA,
  COSTO_DELIVERY,
  PRECIO_PALITO_EXTRA,
  PRECIO_AYUDA_PALITOS,
  maxPalitosGratisFromCart,
  ProductoMinPalitos,
} from "@/utils/checkout";
import SummaryPanel from "@/components/checkout/SummaryPanel";
import PaymentSelector from "@/components/checkout/PaymentSelector";
import { REPEAT_ORDER_META_KEY, type RepeatOrderMeta } from "@/utils/repeatOrder";
import { clearPendingOrder, preparePendingOrder } from "@/utils/pendingOrder";

// Catálogo
import { productos } from "@/data/productos";
type ProductoMin = { id: number; categoria?: string; salsasGratis?: number };

// 👉 usa alias absoluto (más robusto)
const AddressSearch = dynamic(() => import("@/components/AddressSearch"), { ssr: false });

// Index por id del catálogo
const byId = new Map(productos.map((p) => [p.id, p]));

// Salsas gratis por unidad según catálogo
const salsasGratisPorUnidad = (it: CartItemLike): number => {
  const p = byId.get(it.id) as ProductoMin | undefined;
  if (p && typeof p.salsasGratis === "number") return Math.max(0, p.salsasGratis);
  return 1;
};

export default function Checkout() {
  const isChristmas = useChristmasSeason();
  const { cart, removeFromCart } = useCart();
  const latestCart = useRef(cart);
  latestCart.current = cart;
  const user = useUser();
  const [state, dispatch] = useReducer(checkoutReducer, initialCheckoutState);
  const [salsasValidas, setSalsasValidas] = React.useState(false);

  const {
    name,
    lastName,
    phone,
    deliveryType,
    address,
    numeroCasa,
    coords,
    soya,
    teriyaki,
    palitos,
    jengibre,
    wasabi,
    palitosExtra,
    ayudaPalitos,
    observacion,
    paymentMethod,
    pagarCon,
  } = state;

  // Estado de apertura desde /api/status (refresca cada 60s)
  const { data: statusData, isLoading: loadingStatus } = useSWR<StatusApi>(
    "/api/status",
    fetcher,
    {
      refreshInterval: 60_000,
      revalidateOnFocus: true,
      dedupingInterval: 5_000,
    }
  );

  useEffect(() => {
    if (deliveryType === "retiro" && paymentMethod !== "") {
      dispatch({ type: "SET_FIELD", field: "paymentMethod", value: "" });
    }
  }, [deliveryType, paymentMethod, dispatch]);

  const abierto = statusData?.abierto === true;
  const statusLabel =
    loadingStatus
      ? "Comprobando horario…"
      : abierto
      ? statusData?.nextClose
        ? `Abierto • cierra ${statusData.nextClose.human}`
        : "Abierto"
      : statusData?.nextOpen
      ? `Cerrado • abrimos ${statusData.nextOpen.human}`
      : "Cerrado";

  // Cart tipado
  const cartTyped = useMemo(() => cart as unknown as CartItemLike[], [cart]);

  const subtotalProductos = useMemo(
    () => cartTyped.reduce((acc, it) => acc + priceOf(it) * it.cantidad, 0),
    [cartTyped]
  );

  // Tope de palitos gratis desde catálogo
  const maxPalitosGratis = useMemo(
    () => maxPalitosGratisFromCart(cartTyped, byId as Map<number, ProductoMinPalitos>),
    [cartTyped]
  );

  const [estimateText, setEstimateText] = React.useState<string | null>(null);
  const userProfileCtx = useUserProfile();
  const profile = userProfileCtx?.profile ?? null;
  const [savedAddresses, setSavedAddresses] = React.useState<SavedAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = React.useState<number | null>(null);
  const [deletingAddressIds, setDeletingAddressIds] = React.useState<number[]>([]);
  const [addingNewAddress, setAddingNewAddress] = React.useState(false);
  const [newAddressCandidate, setNewAddressCandidate] = React.useState<{ address: string; coords: [number, number] } | null>(null);
  const [addressLabelInput, setAddressLabelInput] = React.useState("");
  const [saveAddressError, setSaveAddressError] = React.useState<string | null>(null);
  // Map of cartKey -> included (true means included in order)
  const addressLimitReached = savedAddresses.length >= MAX_SAVED_ADDRESSES;
  const [repeatMeta, setRepeatMeta] = React.useState<RepeatOrderMeta | null>(null);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const rawMeta = sessionStorage.getItem(REPEAT_ORDER_META_KEY);
    if (!rawMeta) return;
    sessionStorage.removeItem(REPEAT_ORDER_META_KEY);
    try {
      const meta = JSON.parse(rawMeta) as RepeatOrderMeta;
      setRepeatMeta(meta);
      const normalizedDelivery =
        meta?.deliveryType === "delivery"
          ? "delivery"
          : meta?.deliveryType === "retiro"
          ? "retiro"
          : null;
      if (normalizedDelivery) {
        dispatch({ type: "SET_FIELD", field: "deliveryType", value: normalizedDelivery });
        if (normalizedDelivery === "delivery") {
          setAddingNewAddress(false);
        }
      }
      if (typeof meta?.address === "string" && meta.address.trim()) {
        let addressValue = meta.address.trim();
        let numeroCasaFromAddress = "";
        const numeroMatch = addressValue.match(/(?:^|,\s*)(?:N°|No\.?|#)\s*([A-Za-z0-9-]+)/i);
        if (numeroMatch) {
          numeroCasaFromAddress = numeroMatch[1].trim();
          addressValue = addressValue.replace(/(?:,\s*)?(?:N°|No\.?|#)\s*[A-Za-z0-9-]+\s*$/i, "").trim();
        }
        dispatch({ type: "SET_FIELD", field: "address", value: addressValue || meta.address });
        if (numeroCasaFromAddress) {
          dispatch({ type: "SET_FIELD", field: "numeroCasa", value: numeroCasaFromAddress });
        }
        setSelectedAddressId(null);
        setAddressLabelInput("");
        setSaveAddressError(null);
        setNewAddressCandidate(null);
      }
    } catch (err) {
      console.warn("No se pudo aplicar la metadata del pedido repetido", err);
    }
  }, [dispatch, setSelectedAddressId, setAddressLabelInput, setSaveAddressError, setNewAddressCandidate, setAddingNewAddress, repeatMeta]);

  React.useEffect(() => {
    if (!repeatMeta || !repeatMeta.address) return;
    if (!savedAddresses.length) return;
    const desired = repeatMeta.address.trim();
    if (!desired) return;
    const normalizedDesired = desired.replace(/\s+/g, " ").trim().toLowerCase();

    const matched = savedAddresses.find((addr) => {
      const shortFull = shortLabelFromSavedAddress(addr);
      const normalizedShort = shortFull.replace(/\s+/g, " ").trim().toLowerCase();
      if (normalizedShort === normalizedDesired) return true;
      const baseOnly = toShortCLAddress(addr.address_text).replace(/\s+/g, " ").trim().toLowerCase();
      return baseOnly === normalizedDesired;
    });

    if (!matched) return;

    const coordsPair = coordsToLngLat(matched.coords);
    const numero = extractNumeroCasa(matched);

    dispatch({ type: "SET_FIELD", field: "address", value: matched.address_text });
    dispatch({ type: "SET_FIELD", field: "coords", value: coordsPair });
    dispatch({ type: "SET_FIELD", field: "numeroCasa", value: numero });
    setSelectedAddressId(matched.id);
    setAddingNewAddress(false);
    setAddressLabelInput("");
    setSaveAddressError(null);
    setNewAddressCandidate(null);
    setRepeatMeta(null);
  }, [repeatMeta, savedAddresses, dispatch]);

  React.useEffect(() => {
    if (addressLimitReached && addingNewAddress) {
      setAddingNewAddress(false);
      setNewAddressCandidate(null);
      setAddressLabelInput("");
    }
  }, [addressLimitReached, addingNewAddress]);

  React.useEffect(() => {
    if (!addressLimitReached) {
      setSaveAddressError(null);
    }
  }, [addressLimitReached]);
  const [includedMap, setIncludedMap] = React.useState<Record<string, boolean>>(() => {
    const m: Record<string, boolean> = {};
    for (const it of cartTyped) m[`${it.id}:${it.opcion?.id ?? 'base'}`] = true;
    return m;
  });

  // Keep includedMap in sync when cart changes: add new keys defaulting to true, remove absent keys
  useEffect(() => {
    setIncludedMap((prev) => {
      const next: Record<string, boolean> = {};
      for (const it of cartTyped) {
        const k = `${it.id}:${it.opcion?.id ?? 'base'}`;
        next[k] = k in prev ? prev[k] : true;
      }
      return next;
    });
  }, [cartTyped]);

  // Items that are included in the order according to includedMap
  const includedCart = useMemo(() => {
    return cartTyped.filter((it) => includedMap[`${it.id}:${it.opcion?.id ?? 'base'}`] !== false);
  }, [cartTyped, includedMap]);

  // Fetch estimate when deliveryType or on mount
  useEffect(() => {
    let mounted = true;
    const t = deliveryType === 'delivery' ? 'delivery' : 'retiro';
    fetch(`/api/estimate?type=${t}`)
      .then((r) => r.json())
      .then((d) => {
        if (!mounted) return;
        if (d?.ok) setEstimateText(d.estimatedText ?? d.estimatedMax ?? null);
      })
      .catch(() => {
        if (mounted) setEstimateText(null);
      });
    return () => { mounted = false; };
  }, [deliveryType]);

  // Fetch saved addresses for logged-in user
  useEffect(() => {
    let mounted = true;
    if (!user) {
      setSavedAddresses([]);
      setSelectedAddressId(null);
      return;
    }
    fetch('/api/user/addresses')
      .then((r) => r.json())
      .then((d) => {
        if (!mounted) return;
        const fetched = ((d?.addresses ?? []) as SavedAddress[]).slice(0, MAX_SAVED_ADDRESSES);
        setSavedAddresses(fetched);
        setSelectedAddressId((prev) => {
          if (prev === null) return null;
          return fetched.some((addr) => addr.id === prev) ? prev : null;
        });
        setAddressLabelInput("");
        setSaveAddressError(null);
      })
      .catch(() => {
        if (mounted) setSavedAddresses([]);
      });
    return () => { mounted = false; };
  }, [user]);

  // Cálculos monetarios/totales
  const {
    totalProductos,
    costoPalitosExtra,
    costoAyudaPalitos,
    deliveryFee,
    totalFinal,
    gratisBasicas,
  } = useMemo(() => {
    const prod = includedCart.reduce((acc, it) => acc + priceOf(it) * it.cantidad, 0);

    // Pool de salsas gratis según catálogo (based on included items)
    const gratis = includedCart.reduce(
      (sum, item) => sum + salsasGratisPorUnidad(item) * item.cantidad,
      0
    );

    const soyaG = Number(soya || 0);
    const teriG = Number(teriyaki || 0);

    const capSoya = Math.max(0, gratis - teriG);
    const capTeri = Math.max(0, gratis - soyaG);
    const freeS = Math.min(soyaG, capSoya);
    const freeT = Math.min(teriG, capTeri);

    const pSoya = Math.max(0, soyaG - freeS);
    const pTeri = Math.max(0, teriG - freeT);

    const costoSoya = pSoya * PRECIO_SOYA_EXTRA;
    const costoTeri = pTeri * PRECIO_TERIYAKI_EXTRA;

    // Solo mantener palitos extra y ayuda palitos
    const cPalitosExtra = Number(palitosExtra || 0) * PRECIO_PALITO_EXTRA;
    const cAyudaPalitos = Number(ayudaPalitos || 0) * PRECIO_AYUDA_PALITOS;

    const fee = deliveryType === "delivery" ? COSTO_DELIVERY : 0;

    // Total simplificado: solo productos + salsas gratis cobradas + palitos + delivery
    const total = prod + costoSoya + costoTeri + cPalitosExtra + cAyudaPalitos + fee;

    return {
      totalProductos: prod,
      costoPalitosExtra: cPalitosExtra,
      costoAyudaPalitos: cAyudaPalitos,
      deliveryFee: fee,
      totalFinal: total,
      gratisBasicas: gratis,
    };
  }, [
    includedCart,
    soya,
    teriyaki,
    palitosExtra,
    ayudaPalitos,
    deliveryType,
  ]);

  const now = new Date();
  const isWeekday = now.getDay() >= 1 && now.getDay() <= 5;
  const isBeforeDeliveryHour = now.getHours() < DELIVERY_START_HOUR;
  const deliveryScheduleBlocked = deliveryType === "delivery" && isWeekday && isBeforeDeliveryHour;
  const deliveryMinTotalBlocked = deliveryType === "delivery" && totalFinal < DELIVERY_MIN_TOTAL;

  const requiresPayment = deliveryType === "delivery";

  // La validación de salsas se hará en el componente ExtrasSelector con los checkboxes

  const canSubmitBase =
    // require authenticated user; name/phone are taken from profile
    !!user && !!profile &&
    (!requiresPayment || paymentMethod !== "") &&
    // Para delivery: requerimos una dirección guardada o coords y número de domicilio
    (deliveryType === "retiro" || (selectedAddressId !== null || (coords && (REGEX_NUMERO_CALLE.test(address) || (numeroCasa && numeroCasa.trim().length > 0))))) &&
    salsasValidas; // ✅ Agregar validación de salsas

  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [showOrderModal, setShowOrderModal] = useState(false);
  const [lastOrderId, setLastOrderId] = useState<number | null>(null);
  const [orderEmailStatus, setOrderEmailStatus] = useState<"sent" | "failed" | "unknown">("unknown");
  const [birthdayEligibility, setBirthdayEligibility] = useState<BirthdayEligibility | null>(null);
  const [birthdayStatusLoading, setBirthdayStatusLoading] = useState(false);
  const [skipBirthdayCoupon, setSkipBirthdayCoupon] = useState(false);
  const [giftCardCodeInput, setGiftCardCodeInput] = useState('');
  const [giftCard, setGiftCard] = useState<{ code: string; amount_total: number; amount_remaining: number } | null>(null);
  const [giftCardError, setGiftCardError] = useState<string | null>(null);
  const [promoCodeError, setPromoCodeError] = useState<string | null>(null);
  const [appliedPromoCode, setAppliedPromoCode] = useState<string | null>(null);
  const [validatingGiftCard, setValidatingGiftCard] = useState(false);
  const [giftCardLoading, setGiftCardLoading] = useState(false);
  const [giftCardDeferred, setGiftCardDeferred] = useState(false);

  const birthdayCouponEligible = birthdayEligibility?.eligibleNow ?? false;
  const promoCouponApplied = appliedPromoCode === MASUSHI_DAY_CODE;

  const birthdayCouponActive = useMemo(
    () => birthdayCouponEligible && !skipBirthdayCoupon && !promoCouponApplied,
    [birthdayCouponEligible, skipBirthdayCoupon, promoCouponApplied],
  );

  const birthdayCouponApplied = birthdayCouponActive;

  const birthdayDiscountPercent = birthdayEligibility?.discountPercent ?? BIRTHDAY_DISCOUNT_PERCENT;
  const discountableTotal = useMemo(() => Math.max(0, totalFinal - deliveryFee), [totalFinal, deliveryFee]);

  const birthdayDiscountAmount = useMemo(() => {
    if (!birthdayCouponActive) return 0;
    return Math.max(0, Math.round(discountableTotal * birthdayDiscountPercent / 100));
  }, [birthdayCouponActive, discountableTotal, birthdayDiscountPercent]);

  const promoDiscountAmount = useMemo(() => {
    if (!promoCouponApplied) return 0;
    return Math.max(0, Math.round(discountableTotal * MASUSHI_DAY_PERCENT / 100));
  }, [promoCouponApplied, discountableTotal]);

  const couponDiscountAmount = promoDiscountAmount > 0 ? promoDiscountAmount : birthdayDiscountAmount;

  const totalAfterDiscount = useMemo(
    () => Math.max(0, totalFinal - couponDiscountAmount),
    [totalFinal, couponDiscountAmount],
  );

  const giftCardAppliedAmount = useMemo(() => {
    if (!giftCard || giftCardDeferred) return 0;
    return Math.min(totalAfterDiscount, giftCard.amount_remaining);
  }, [giftCard, giftCardDeferred, totalAfterDiscount]);

  const totalAfterGiftCard = useMemo(
    () => Math.max(0, totalAfterDiscount - giftCardAppliedAmount),
    [totalAfterDiscount, giftCardAppliedAmount],
  );

  const birthdayCouponCode = birthdayCouponActive ? BIRTHDAY_COUPON_CODE : null;
  const couponCodeToSend = promoCouponApplied ? appliedPromoCode : birthdayCouponCode;

  const birthdayWeekRangeLabel = useMemo(() => {
    if (!birthdayEligibility) return null;
    const bounds = getBirthdayWeekBounds(
      birthdayEligibility.birthday,
      birthdayEligibility.window ?? birthdayEligibility.nextWindow ?? null,
    );
    return bounds ? formatBirthdayWeekRange(bounds) : null;
  }, [birthdayEligibility]);

  const birthdayValidityReminder = birthdayWeekRangeLabel
    ? `${birthdayWeekRangeLabel}.`
    : 'Recuerda usarlo en tu semana de cumpleaños.';

  const birthdayCardTitle = birthdayCouponApplied
    ? "Descuento de cumpleaños activo"
    : "Descuento de cumpleaños guardado";

  const birthdayCardBody = birthdayCouponApplied
    ? `${birthdayDiscountPercent}% · código ${BIRTHDAY_COUPON_CODE}. Se aplicará automáticamente en este pedido y es válido una sola vez durante tu semana de cumpleaños.`
    : `Lo guardaste para usarlo en otra compra de esta semana. Cuando quieras activarlo, presiona "Usar en este pedido". ${birthdayValidityReminder}`;

  const handleDeferBirthdayCoupon = useCallback(() => {
    setSkipBirthdayCoupon(true);
  }, []);

  const handleActivateBirthdayCoupon = useCallback(() => {
    setSkipBirthdayCoupon(false);
  }, []);

  const handleApplyDiscountOrGiftCard = useCallback(async () => {
    const code = giftCardCodeInput.trim();
    if (!code) {
      setGiftCardError('Ingresa un código');
      setPromoCodeError(null);
      return;
    }

    const normalizedCode = code.toUpperCase();
    if (normalizedCode === MASUSHI_DAY_CODE) {
      setGiftCardError(null);
      if (!isMasushiDayActive()) {
        setPromoCodeError('Código expirado, válido el 18 de junio.');
        return;
      }
      if (deliveryType !== "retiro") {
        setPromoCodeError(`${MASUSHI_DAY_CODE} aplica solo para retiro en local.`);
        return;
      }
      setAppliedPromoCode(MASUSHI_DAY_CODE);
      setPromoCodeError(null);
      return;
    }

    setGiftCardError(null);
    setPromoCodeError(null);
    setValidatingGiftCard(true);
    try {
      const resp = await fetch('/api/giftcards/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const json = await resp.json();
      if (!resp.ok) {
        setGiftCard(null);
        setGiftCardError(json?.error || 'No se pudo validar la gift card');
        return;
      }
      const card = json?.giftCard;
      if (!card) {
        setGiftCardError('Respuesta inválida del servidor');
        return;
      }
      setGiftCard({
        code: card.code,
        amount_total: Number(card.amount_total) || 0,
        amount_remaining: Number(card.amount_remaining) || 0,
      });
      setGiftCardDeferred(false);
      setGiftCardError(null);
    } catch (e) {
      console.error('Error applying gift card', e);
      setGiftCardError('No se pudo validar la gift card');
    } finally {
      setValidatingGiftCard(false);
    }
  }, [giftCardCodeInput, deliveryType]);

  // Cargar gift card reclamada y con saldo para el usuario
  useEffect(() => {
    if (!user) {
      setGiftCard(null);
      setGiftCardCodeInput('');
      setGiftCardDeferred(false);
      setAppliedPromoCode(null);
      setPromoCodeError(null);
      return;
    }
    const fetchClaimedGiftCard = async () => {
      setGiftCardLoading(true);
      try {
        const resp = await fetch('/api/giftcards');
        if (!resp.ok) return;
        const json = await resp.json();
        const cards = (json?.giftCards ?? []) as Array<any>;
        const mine = cards.find((c) => c.claimed_by_user_id === user.id && c.status === 'active' && Number(c.amount_remaining) > 0);
        if (mine) {
          setGiftCard({
            code: mine.code,
            amount_total: Number(mine.amount_total) || 0,
            amount_remaining: Number(mine.amount_remaining) || 0,
          });
          setGiftCardCodeInput(mine.code || '');
          setGiftCardError(null);
          setGiftCardDeferred(false);
        }
      } catch (e) {
        console.error('Error fetching claimed gift card', e);
      } finally {
        setGiftCardLoading(false);
      }
    };
    fetchClaimedGiftCard();
  }, [user]);

  useEffect(() => {
    if (deliveryType !== "retiro" && appliedPromoCode === MASUSHI_DAY_CODE) {
      setAppliedPromoCode(null);
      setPromoCodeError(`${MASUSHI_DAY_CODE} aplica solo para retiro en local.`);
    }
  }, [deliveryType, appliedPromoCode]);

  const fetchBirthdayEligibility = useCallback(async () => {
    if (!user) {
      setBirthdayEligibility(null);
      setBirthdayStatusLoading(false);
      return;
    }
    setBirthdayStatusLoading(true);
    try {
      const response = await fetch("/api/coupons/birthday");
      if (!response.ok) {
        setBirthdayEligibility(null);
        return;
      }
      const data = await response.json();
      setBirthdayEligibility((data?.eligibility ?? null) as BirthdayEligibility | null);
    } catch (error) {
      console.error("Error fetching birthday eligibility:", error);
      setBirthdayEligibility(null);
    } finally {
      setBirthdayStatusLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setBirthdayEligibility(null);
      setBirthdayStatusLoading(false);
      return;
    }
    fetchBirthdayEligibility();
  }, [user, fetchBirthdayEligibility]);

  useEffect(() => {
    if (!user) {
      setSkipBirthdayCoupon(false);
    }
  }, [user]);

  useEffect(() => {
    if (!birthdayCouponEligible) {
      setSkipBirthdayCoupon(false);
    }
  }, [birthdayCouponEligible]);

  // ⚠️ No permitir enviar si el estado aún está cargando o si ya estamos enviando
  const canSubmit =
    canSubmitBase &&
    abierto === true &&
    !loadingStatus &&
    !submitting &&
    !showOrderModal &&
    includedCart.length > 0 &&
    !deliveryScheduleBlocked &&
    !deliveryMinTotalBlocked;

  const handleSubmit = async (e?: React.FormEvent | React.MouseEvent) => {
    e?.preventDefault();

    if (submittingRef.current) return;

    if (includedCart.length === 0) {
      alert("Tu carrito está vacío");
      return;
    }

    if (!salsasValidas) {
      alert("Debes seleccionar al menos una salsa de cada tipo o marcar las casillas correspondientes (Sin salsas Soya/Teriyaki o Sin Jengibre/Wasabi)");
      return;
    }

    if (deliveryScheduleBlocked) {
      alert(WEEKDAY_DELIVERY_MESSAGE);
      return;
    }

    if (deliveryMinTotalBlocked) {
      alert(`El monto mínimo para delivery es ${fmt(DELIVERY_MIN_TOTAL)}.`);
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    let orderCompleted = false;

    try {
      const statusResp = await fetch(`/api/status?t=${Date.now()}`, { cache: "no-store" });
      const od = (await statusResp.json()) as StatusApi | undefined;

      if (!od?.abierto) {
        alert(
          od?.nextOpen?.human
            ? `Estamos cerrados. Abrimos ${od.nextOpen.human}.`
            : "Estamos cerrados en este momento."
        );
        return;
      }

      if (deliveryType === "delivery") {
        if (!coords) {
          alert("Ingrese una dirección válida.");
          return;
        }

        if (!(REGEX_NUMERO_CALLE.test(address) || (numeroCasa && numeroCasa.trim().length > 0))) {
          alert("Debe ingresar un número de domicilio (ej.: N° 1234 o #1234) o completar el campo N° / Dpto.");
          return;
        }

        const { default: booleanPointInPolygon } = await import("@turf/boolean-point-in-polygon");
        const { polygon, point } = await import("@turf/helpers");
        const rings = polygonCoords.map((ring) => {
          const first = ring[0];
          const last = ring[ring.length - 1];
          const isClosed = first && last && first[0] === last[0] && first[1] === last[1];
          return isClosed ? ring : [...ring, first];
        });
        const zonaPolygon = polygon(rings);
        const inside = booleanPointInPolygon(point(coords), zonaPolygon);
        if (!inside) {
          alert("Lo sentimos, tu dirección está fuera de la zona de reparto.");
          return;
        }
      }

      const includedItems = cartTyped.filter((it) => includedMap[`${it.id}:${it.opcion?.id ?? "base"}`] !== false);
      const productosTexto = includedItems
        .map((item) => {
          const lineaNombre = `${nameWithTipo(item)} x${item.cantidad}`;
          const totalLinea = fmt(priceOf(item) * item.cantidad);
          return ` ${lineaNombre} — ${totalLinea}`;
        })
        .join("\n");

      const nSoya = Number(soya || 0);
      const nTeri = Number(teriyaki || 0);
      const nJenGratis = Number(jengibre || 0);
      const nWasGratis = Number(wasabi || 0);
      const nPalitosGratis = Number(palitos || 0);
      const nPalitosExtra = Number(palitosExtra || 0);
      const nAyudaPalitos = Number(ayudaPalitos || 0);

      const lineasSalsas: string[] = [];
      if (nSoya > 0) lineasSalsas.push(`Soya (gratis): ${nSoya}`);
      if (nTeri > 0) lineasSalsas.push(`Teriyaki (gratis): ${nTeri}`);
      if (nJenGratis > 0) lineasSalsas.push(`Jengibre: Sí`);
      if (nWasGratis > 0) lineasSalsas.push(`Wasabi: Sí`);
      if (nSoya === 0 && nTeri === 0) lineasSalsas.push("Sin salsas Soya/Teriyaki");
      if (nJenGratis === 0 && nWasGratis === 0) lineasSalsas.push("Jengibre: No | Wasabi: No");

      const lineasPalitos: string[] = [];
      if (nPalitosGratis > 0) lineasPalitos.push(`Palitos (gratis): ${nPalitosGratis}`);
      if (nPalitosExtra > 0) lineasPalitos.push(`Palitos extra: ${nPalitosExtra} = ${fmt(costoPalitosExtra)}`);
      if (nAyudaPalitos > 0) lineasPalitos.push(`Ayuda palitos: ${nAyudaPalitos} = ${fmt(costoAyudaPalitos)}`);

      const bloqueSalsasPalitos =
        [...lineasSalsas, ...lineasPalitos].length > 0
          ? `\n--- Salsas y palitos ---\n${[...lineasSalsas, ...lineasPalitos].join("\n")}\n`
          : "";

      const pieces = [toShortCLAddress(address)];
      if (numeroCasa && numeroCasa.trim()) pieces.push(`N° ${numeroCasa.trim()}`);
      const shortAddress = pieces.filter(Boolean).join(", ");

      if (!user) {
        alert("Debes iniciar sesión para realizar pedidos.");
        return;
      }

      const orderItems = cartTyped
        .filter((it) => includedMap[`${it.id}:${((it as unknown) as { opcion?: { id?: string } }).opcion?.id ?? "base"}`] !== false)
        .map((it) => {
          const opcion = (it as unknown as { opcion?: unknown }).opcion as unknown;
          return {
            codigo: codePartOf(it),
            nombre: it.nombre,
            valor: priceOf(it),
            cantidad: it.cantidad,
            opcion,
          };
        });

      const orderPayload = {
        items: orderItems,
        total: totalFinal,
        delivery_type: deliveryType,
        address: deliveryType === "delivery" ? shortAddress : null,
        payment_method: deliveryType === "delivery" ? paymentMethod : null,
        pagar_con: deliveryType === "delivery" && paymentMethod === "efectivo" && pagarCon ? pagarCon : null,
        customer: {
          name: `${name} ${lastName}`,
          phone,
        },
        ...(couponCodeToSend ? { coupon_code: couponCodeToSend } : {}),
        ...(giftCard ? { gift_card_code: giftCard.code } : {}),
        extras: bloqueSalsasPalitos.trim(),
        extrasDetalle: {
          soya: nSoya,
          teriyaki: nTeri,
          jengibreGratis: nJenGratis,
          wasabiGratis: nWasGratis,
          palitosGratis: nPalitosGratis,
          palitosExtra: nPalitosExtra,
          ayudaPalitos: nAyudaPalitos,
        },
        observaciones: observacion && observacion.trim() ? observacion.trim() : null,
      };
      const idempotencyStorageKey = `masushi.pendingOrder.${user.id}`;
      const digest = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(orderPayload)));
      const fingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
      let attempt: { key: string; isRetry: boolean };
      try {
        attempt = preparePendingOrder(window.sessionStorage, idempotencyStorageKey, fingerprint, () => window.crypto.randomUUID());
      } catch (error) {
        console.error("No se pudo preparar el pedido:", error);
        alert(error instanceof Error ? error.message : "No se pudo preparar el pedido. Intenta de nuevo.");
        return;
      }
      const idempotencyKey = attempt.key;
      const submittedCart = cart.filter((item) => includedMap[`${item.id}:${item.opcion?.id ?? "base"}`] !== false);
      const resp = await fetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...orderPayload, idempotency_key: idempotencyKey }),
      });

      const json = await resp.json().catch(() => null);
      if (!resp.ok) {
        console.error("Error saving order:", json);
        if (resp.status === 400 && !attempt.isRetry) {
          clearPendingOrder(window.sessionStorage, idempotencyStorageKey, idempotencyKey);
        }
        const serverMsg = typeof json?.error === "string" ? json.error : null;
        alert(serverMsg ?? "No se pudo guardar el pedido. Intenta de nuevo.");
        return;
      }

      const oid = json?.order?.id;
      if (!oid) throw new Error("La respuesta no contiene el número de pedido.");

      for (const item of submittedCart) {
        const current = latestCart.current.find((entry) => entry.cartKey === item.cartKey);
        if (current && JSON.stringify(current) === JSON.stringify(item)) removeFromCart(item.cartKey);
      }

      setLastOrderId(oid as number);
      setOrderEmailStatus(json?.email?.status === "sent" ? "sent" : json?.email?.status === "failed" ? "failed" : "unknown");
      orderCompleted = true;
      setShowOrderModal(true);
      fetchBirthdayEligibility();
      try {
        clearPendingOrder(window.sessionStorage, idempotencyStorageKey, idempotencyKey);
      } catch (error) {
        console.error("No se pudo limpiar el pedido pendiente:", error);
        alert("Tu pedido fue recibido, pero no pudimos limpiar el intento guardado. Si tienes problemas para hacer otro pedido, contacta al local.");
      }
    } catch (error) {
      console.error("Error procesando pedido:", error);
      alert("No pudimos confirmar el pedido. Revisa tus pedidos o contacta al local; si vuelves a intentarlo, no cambies sus datos.");
    } finally {
      if (!orderCompleted) submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const inputBase =
    "w-full rounded-xl border border-white/10 bg-[#1a1a1a]/80 px-3 py-2 text-neutral-100 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#93C021] focus:border-transparent";
  const card = "border border-white/10 rounded-2xl bg-[#111111]/70 shadow-xl";

  return (
    <>
    <Seo title="Panel de administración — Masushi" canonicalPath="/admin" noIndex />
      <Navbar />
      <div className="min-h-screen bg-black text-neutral-100">
  <div className="w-full px-3 lg:px-30 py-6">
          <div className="mb-6">
            <div className={`mt-2 h-1 w-24 bg-gradient-to-r ${ACCENT_FROM} ${ACCENT_TO} rounded-full`} />
          </div>

          {/* Layout de 2 columnas: left flexible, right fixed width */}
          <div className="grid grid-cols-1 gap-6 lg:[grid-template-columns:1fr_780px]">
            {/* Columna izquierda: Delivery / Tipo / Dirección (sin recuadro exterior) */}
            <div className="p-4 lg:pr-2 lg:pl-0"> 
              {/* Estado de apertura */}
              <div className="rounded-xl bg-[#1a1a1a]/70 border border-white/10 p-3 text-sm flex items-center justify-between">
                <span className={abierto ? "text-[#D1933E]" : "text-amber-300"}>{statusLabel}</span>
                {statusData?.timeZone && <span className="text-neutral-400" />}
              </div>

              {/* Delivery form controls (moved here) */}
              <div className="mt-4">
                <label className="block font-medium mb-2 text-neutral-200">Tipo de entrega</label>
                <div role="tablist" aria-label="Tipo de entrega" className="w-full inline-flex items-center rounded-full bg-[#1a1a1a]/70 p-1 shadow-inner">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={deliveryType === 'delivery'}
                    onClick={() => dispatch({ type: "SET_FIELD", field: "deliveryType", value: 'delivery' })}
                    className={`flex-1 text-sm font-medium h-10 flex items-center justify-center rounded-full transition-all duration-150 ${deliveryType === 'delivery' ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-300 hover:bg-[#222]/60'}`}
                  >
                    Despacho
                  </button>
                  <div className="w-2" />
                  <button
                    type="button"
                    role="tab"
                    aria-selected={deliveryType === 'retiro'}
                    onClick={() => dispatch({ type: "SET_FIELD", field: "deliveryType", value: 'retiro' })}
                    className={`flex-1 text-sm font-medium h-10 flex items-center justify-center rounded-full transition-all duration-150 ${deliveryType === 'retiro' ? 'bg-white text-neutral-900 shadow-sm' : 'text-neutral-300 hover:bg-[#222]/60'}`}
                  >
                    Retiro
                  </button>
                </div>
              </div>

              {deliveryType === "delivery" && (
                <>
                  <div className="mt-4">
                    <PaymentSelector 
                      paymentMethod={paymentMethod} 
                      pagarCon={pagarCon}
                      totalAPagar={totalAfterGiftCard}
                      dispatch={dispatch} 
                    />
                  </div>

                  <div className="mt-4">
                    <label className="block font-medium mb-2 text-neutral-200">Direcciones</label>
                    {savedAddresses.length > 0 && (
                      <div className="mb-3">
                        {savedAddresses.map((a) => {
                          const alias = (a.label ?? "").trim();
                          const numeroGuardado = extractNumeroCasa(a);
                          const coordsPair = coordsToLngLat(a.coords);
                          const isSelected = selectedAddressId === a.id;
                          return (
                            <div key={a.id} className={`block p-3 rounded-md border ${isSelected ? 'border-[#93C021] bg-[#1a1a1a]/60' : 'border-white/5'} mb-2`}>
                              <div className="flex items-start justify-between">
                                <label
                                  className="flex-1 cursor-pointer"
                                  onClick={() => {
                                    setSelectedAddressId(a.id);
                                    setAddingNewAddress(false);
                                    dispatch({ type: "SET_FIELD", field: "address", value: a.address_text });
                                    dispatch({ type: "SET_FIELD", field: "coords", value: coordsPair });
                                    dispatch({ type: "SET_FIELD", field: "numeroCasa", value: numeroGuardado });
                                    setAddressLabelInput("");
                                    setSaveAddressError(null);
                                    setNewAddressCandidate(null);
                                  }}
                                >
                                  <div className="flex items-center">
                                    <input type="radio" name="savedAddress" checked={isSelected} readOnly className="mr-2" />
                                    <span className="font-medium">{alias || 'Dirección guardada'}</span>
                                  </div>
                                  <div className="text-sm text-neutral-400">
                                    {a.address_text}
                                    {numeroGuardado ? ` - ${numeroGuardado}` : ""}
                                  </div>
                                </label>
                                <div className="ml-3 flex-shrink-0">
                                  <button
                                    type="button"
                                    aria-label={`Eliminar dirección ${a.address_text}`}
                                    onClick={async (e) => {
                                      e.stopPropagation();
                                      setDeletingAddressIds(prev => [...prev, a.id]);
                                      try {
                                        const ok = await userProfileCtx?.deleteAddress(a.id);
                                        if (ok) {
                                          setSavedAddresses(prev => prev.filter(x => x.id !== a.id));
                                          if (selectedAddressId === a.id) {
                                            setSelectedAddressId(null);
                                            dispatch({ type: "SET_FIELD", field: "address", value: "" });
                                            dispatch({ type: "SET_FIELD", field: "coords", value: null });
                                            dispatch({ type: "SET_FIELD", field: "numeroCasa", value: "" });
                                          }
                                          setSaveAddressError(null);
                                        }
                                      } finally {
                                        setDeletingAddressIds(prev => prev.filter(id => id !== a.id));
                                      }
                                    }}
                                    className="p-1 rounded-md text-neutral-400 hover:text-red-500 focus:outline-none focus:ring-2 focus:ring-red-500"
                                    disabled={deletingAddressIds.includes(a.id)}
                                  >
                                    {deletingAddressIds.includes(a.id) ? (
                                      <FaSpinner className="h-4 w-4 animate-spin" aria-hidden="true" />
                                    ) : (
                                      <FaTrashAlt className="h-4 w-4" aria-hidden="true" />
                                    )}
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="mb-3 flex flex-col gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          if (addressLimitReached && !addingNewAddress) return;
                          setAddingNewAddress((v) => !v);
                          if (!addingNewAddress) {
                            setSelectedAddressId(null);
                            setAddressLabelInput("");
                            setSaveAddressError(null);
                          }
                        }}
                        className={`text-sm underline ${addressLimitReached && !addingNewAddress ? 'cursor-not-allowed text-neutral-500' : ''}`}
                        disabled={addressLimitReached && !addingNewAddress}
                      >
                        {addingNewAddress ? 'Cancelar' : 'Agregar nueva dirección'}
                      </button>
                      {addressLimitReached && !addingNewAddress && (
                        <span className="text-xs text-neutral-400">
                          Alcanzaste el máximo de {MAX_SAVED_ADDRESSES} direcciones guardadas. Elimina una para agregar otra.
                        </span>
                      )}
                    </div>

                    {addingNewAddress && (
                      <div className="mb-3">
                        <AddressSearch polygonCoords={polygonCoords} displayFullAddress={true} onValidAddress={(addr, crds) => {
                          // Populate the form but don't auto-save. User must confirm save.
                          dispatch({ type: "SET_FIELD", field: "address", value: addr });
                          dispatch({ type: "SET_FIELD", field: "coords", value: crds });
                          setNewAddressCandidate({ address: addr, coords: crds });
                          setSaveAddressError(null);
                        }} />

                        <div className="mt-3 flex flex-col gap-2">
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                            <input
                              id="aliasDireccion"
                              type="text"
                              className={`${inputBase} sm:w-56`}
                              placeholder="Nombre (ej. Casa mama)"
                              value={addressLabelInput}
                              onChange={(e) => {
                                setAddressLabelInput(e.target.value);
                                setSaveAddressError(null);
                              }}
                              maxLength={64}
                            />
                            <input
                              id="numeroCasa_in_block"
                              type="text"
                              className={`${inputBase} sm:w-44`}
                              placeholder="N° casa / Depto (opcional)"
                              value={numeroCasa || ""}
                              onChange={(e) => {
                                setSaveAddressError(null);
                                dispatch({ type: "SET_FIELD", field: "numeroCasa", value: e.target.value });
                              }}
                            />
                          </div>
                          {saveAddressError && (
                            <div className="text-xs text-red-400">{saveAddressError}</div>
                          )}
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={!newAddressCandidate || addressLimitReached}
                              onClick={async () => {
                                if (!newAddressCandidate || addressLimitReached) {
                                  setSaveAddressError(`Alcanzaste el máximo de ${MAX_SAVED_ADDRESSES} direcciones guardadas.`);
                                  return;
                                }
                                try {
                                  const lat = newAddressCandidate.coords[1];
                                  const lng = newAddressCandidate.coords[0];
                                  const saved = await userProfileCtx?.addAddress({
                                    address: newAddressCandidate.address,
                                    coords: { lat, lng },
                                    label: addressLabelInput.trim() ? addressLabelInput.trim() : null,
                                    numeroCasa: numeroCasa ?? null,
                                  });
                                  if (saved) {
                                    setSavedAddresses(prev => [saved, ...prev].slice(0, MAX_SAVED_ADDRESSES));
                                    setSelectedAddressId(saved.id);
                                    setAddingNewAddress(false);
                                    setNewAddressCandidate(null);
                                    setAddressLabelInput("");
                                    setSaveAddressError(null);
                                  } else {
                                    setSaveAddressError(`No se pudo guardar la dirección. Verifica que no hayas alcanzado el máximo de ${MAX_SAVED_ADDRESSES} direcciones.`);
                                  }
                                } catch (e) {
                                  console.error('Error saving address', e);
                                  setSaveAddressError('No se pudo guardar la dirección. Intenta nuevamente.');
                                }
                              }}
                            className="rounded-md bg-[#93C021] px-3 py-1 text-sm text-black font-semibold hover:bg-[#7fa01c] disabled:opacity-50"
                            >Guardar dirección</button>
                            <button
                              type="button"
                              onClick={() => {
                                setNewAddressCandidate(null);
                                setAddressLabelInput("");
                                setSaveAddressError(null);
                                setSelectedAddressId(null);
                                dispatch({ type: "SET_FIELD", field: "address", value: "" });
                                dispatch({ type: "SET_FIELD", field: "coords", value: null });
                                dispatch({ type: "SET_FIELD", field: "numeroCasa", value: "" });
                              }}
                              className="text-sm underline"
                            >Limpiar</button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}

              <div className="mt-6 space-y-4">
                {birthdayStatusLoading ? (
                  <div className="h-4">
                    <span className="sr-only">Verificando descuento de cumpleaños…</span>
                  </div>
                ) : birthdayCouponEligible ? (
                    <div className="flex flex-col gap-3 rounded-2xl border border-[#93C021]/40 bg-[#93C021]/10 p-4 text-xs text-[#93C021] shadow-[0_8px_20px_rgba(147,192,33,0.25)]">
                    <div className="flex items-start gap-3">
                      <FaBirthdayCake className="mt-0.5 text-base" aria-hidden="true" />
                      <div className="flex-1">
                        <p className="text-sm font-semibold text-[#93C021]">{birthdayCardTitle}</p>
                        <p className="mt-1 leading-relaxed">{birthdayCardBody}</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-[#93C021]">
                      <button
                        type="button"
                        onClick={birthdayCouponApplied ? handleDeferBirthdayCoupon : handleActivateBirthdayCoupon}
                        className={`rounded-full px-5 py-2 font-semibold transition-all duration-150 ${
                          birthdayCouponApplied
                            ? "bg-[#93C021]/40 text-[#93C021] hover:bg-[#93C021]/60"
                            : "bg-[#93C021] text-white hover:bg-[#93C021] shadow-lg shadow-[#93C021]/40"
                        }`}
                      >
                        {birthdayCouponApplied ? "Guardar para otro pedido" : "Usar en este pedido"}
                      </button>
                      {skipBirthdayCoupon ? (
                        <span className="text-xs text-[#93C021]">{birthdayValidityReminder}</span>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {giftCard ? (
                  <div className="flex flex-col gap-3 rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4 text-xs text-amber-100 shadow-[0_8px_20px_rgba(251,191,36,0.25)]">
                    <div className="flex items-start gap-3">
                      <FaGift className="mt-0.5 text-base" aria-hidden="true" />
                      <div className="flex-1">
                        <p className="text-sm font-semibold text-amber-100">Gift card {giftCardDeferred ? 'guardada' : 'aplicada'}</p>
                        <p className="mt-1 leading-relaxed">Código <span className="font-semibold">{giftCard.code}</span>. Saldo disponible {fmt(giftCard.amount_remaining)} (monto original {fmt(giftCard.amount_total)}). Queda asociada a tu cuenta hasta agotar saldo.</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-amber-100">
                      <button
                        type="button"
                        onClick={() => setGiftCardDeferred((prev) => !prev)}
                        className={`rounded-full px-5 py-2 font-semibold transition-all duration-150 ${
                          giftCardDeferred
                            ? 'bg-amber-700/40 text-amber-100 hover:bg-amber-700/60'
                            : 'bg-amber-500 text-neutral-900 hover:bg-amber-400 shadow-lg shadow-amber-400/40'
                        }`}
                      >
                        {giftCardDeferred ? 'Usar en este pedido' : 'Guardar para otro pedido'}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Columna derecha: Detalles del pedido (productos, salsas, carrito) */}
             <div className="relative lg:ml-auto min-w-0 lg:w-[780px]">
              {/* Use min-h so inner elements can size, add overflow-hidden and bottom padding to avoid footer overlap on small screens */}
              <div className={`${card} p-4 sticky top-20 min-h-[calc(100vh-9rem)] flex flex-col w-full overflow-hidden pb-28 sm:pb-0`}> 
                <h2 className="text-xl font-bold mb-5 text-neutral-50">Detalles de tu compra</h2>
                <div className="flex-1 pr-2 h-full">
                  {cartTyped.length > 0 && (
                    <SummaryPanel
                      cart={cartTyped}
                      state={state}
                      dispatch={dispatch}
                      subtotalProductos={totalProductos}
                      deliveryType={deliveryType}
                      deliveryFee={deliveryFee}
                      maxGratisBasicas={gratisBasicas}
                      maxPalitosGratis={maxPalitosGratis}
                      onValidationChange={setSalsasValidas} // 👈 callback de validación
                      includedMap={includedMap}
                      onToggleInclude={(cartKey, included) => setIncludedMap((prev) => ({ ...prev, [cartKey]: included }))}
                    />
                  )}
                </div>
                {/* Footer dentro del contenedor derecho (parte inferior del card) */}
                <div className="mt-4 p-4 border-t border-white/5 bg-[#111111] rounded-b-2xl md:relative md:shadow-none md:mx-0 md:max-w-none sm:fixed sm:bottom-4 sm:left-1/2 sm:-translate-x-1/2 sm:w-[calc(100%-2rem)] lg:left-1/2 lg:-translate-x-1/2 lg:w-[750px] sm:z-50 sm:rounded-2xl sm:shadow-lg md:rounded-b-2xl">
                  <div className="mb-4 space-y-2">
                    <label className="block text-sm font-medium text-neutral-200">Código de descuento / Gift card</label>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <input
                        type="text"
                        value={giftCardCodeInput}
                        onChange={(e) => setGiftCardCodeInput(e.target.value)}
                        placeholder="Ingresa tu código"
                        className="flex-1 rounded-lg border border-white/10 bg-[#1a1a1a] px-3 py-2 text-sm text-white placeholder-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#93C021]"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={handleApplyDiscountOrGiftCard}
                          disabled={validatingGiftCard || giftCardLoading}
                          className="rounded-lg bg-[#93C021] px-4 py-2 text-sm font-semibold text-white hover:bg-[#93C021] disabled:opacity-60"
                        >
                          {validatingGiftCard || giftCardLoading ? 'Validando…' : 'Aplicar'}
                        </button>
                        {promoCouponApplied ? (
                          <button
                            type="button"
                            onClick={() => {
                              setAppliedPromoCode(null);
                              setPromoCodeError(null);
                            }}
                            className="rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white hover:bg-white/10"
                          >
                            Quitar cupón
                          </button>
                        ) : null}
                      </div>
                    </div>
                    {giftCardError ? <p className="text-xs text-red-400">{giftCardError}</p> : null}
                    {promoCodeError ? <p className="text-xs text-red-400">{promoCodeError}</p> : null}
                    {promoCouponApplied ? (
                      <p className="text-xs text-[#93C021]">Cupón {MASUSHI_DAY_CODE} aplicado: {MASUSHI_DAY_PERCENT}% para retiro en local.</p>
                    ) : null}
                    {giftCard ? (
                      <p className="text-xs text-[#93C021]">Saldo disponible: {fmt(giftCard.amount_remaining)} (monto original {fmt(giftCard.amount_total)})</p>
                    ) : null}
                  </div>
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-sm text-neutral-400">Subtotal</div>
                    <div className="text-sm font-semibold">{fmt(totalProductos)}</div>
                  </div>
                    {couponCodeToSend && (
                      <div className="flex items-center justify-between mb-2">
                        <div className="text-sm text-neutral-400">Cupón</div>
                        <div className="text-sm font-semibold text-[#93C021]">{couponCodeToSend}</div>
                      </div>
                    )}
                    {birthdayDiscountAmount > 0 && (
                      <div className="flex items-center justify-between mb-2 text-sm text-[#93C021]">
                        <div>Descuento cumpleaños ({birthdayDiscountPercent}%)</div>
                        <div>-{fmt(birthdayDiscountAmount)}</div>
                      </div>
                    )}
                    {promoDiscountAmount > 0 && (
                      <div className="flex items-center justify-between mb-2 text-sm text-[#93C021]">
                        <div>Descuento {MASUSHI_DAY_CODE} ({MASUSHI_DAY_PERCENT}%)</div>
                        <div>-{fmt(promoDiscountAmount)}</div>
                      </div>
                    )}
                    {giftCardAppliedAmount > 0 && (
                      <div className="flex items-center justify-between mb-2 text-sm text-[#93C021]">
                        <div>Gift card {giftCard?.code}</div>
                        <div>-{fmt(giftCardAppliedAmount)}</div>
                      </div>
                    )}
                  {deliveryFee > 0 && (
                    <div className="flex items-center justify-between mb-2">
                      <div className="text-sm text-neutral-400">Delivery</div>
                      <div className="text-sm">{fmt(deliveryFee)}</div>
                    </div>
                  )}
                  <div className="flex items-center justify-between mb-3">
                    <div className="text-lg text-white font-bold">Total</div>
                      <div className="text-lg text-white font-bold">{fmt(totalAfterGiftCard)}</div>
                  </div>
                  {deliveryType === "delivery" && deliveryScheduleBlocked ? (
                    <div className="mb-2 text-sm text-amber-300">{WEEKDAY_DELIVERY_MESSAGE}</div>
                  ) : null}
                  {deliveryType === "delivery" && deliveryMinTotalBlocked ? (
                    <div className="mb-2 text-sm text-amber-300">El monto mínimo para delivery es {fmt(DELIVERY_MIN_TOTAL)}.</div>
                  ) : null}
                  <div className="mb-3 text-sm text-red-400">{estimateText ? `Hora estimada: ${estimateText}` : null}</div>
                  <div>
                    <button
                      type="button"
                      onClick={handleSubmit}
                      disabled={!canSubmit}
                      className={`w-full rounded-full px-6 py-3 font-medium text-white bg-[#D1933E] hover:bg-[#b87a32] shadow-lg disabled:opacity-60 disabled:cursor-not-allowed`}
                    >
                      {submitting
                        ? "Enviando pedido…"
                        : abierto === false
                        ? statusData?.nextOpen
                          ? `Cerrado • abrimos ${statusData.nextOpen.human}`
                          : "Cerrado"
                        : loadingStatus
                        ? "Comprobando horario…"
                        : `Hacer pedido`}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      {showOrderModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-[#111111] rounded-lg p-6 max-w-md w-full shadow-2xl border border-[#1a1a1a]">
            <div className="text-center mb-4">
              <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-[#93C021]/10 mb-3">
                <FaCheckCircle className="h-8 w-8 text-[#93C021]" aria-hidden="true" />
              </div>
              <h3 className="text-2xl font-bold text-[#93C021] mb-2">¡Pedido Recibido! 🍣</h3>
              {lastOrderId && (
                <p className="text-sm text-neutral-400 mb-3">Orden #{lastOrderId}</p>
              )}
            </div>
            
            <div className="bg-[#93C021]/10 border border-[#93C021]/30 rounded-lg p-4 mb-4">
              <p className="text-neutral-200 text-center">
                {orderEmailStatus === "sent" ? (
                  <span className="font-semibold text-white">Enviamos la confirmación de tu pedido a tu correo.</span>
                ) : (
                  <><span className="font-semibold text-white">No pudimos confirmar el envío del correo.</span><br />
                    Tu pedido fue recibido. Si necesitas ayuda, contacta al local.</>
                )}
              </p>
            </div>

            <div className="text-center text-sm text-neutral-400 mb-4">
              {isChristmas ? "¡Gracias por celebrar con Masushi! 🎄🥢" : "Gracias por preferirnos 🥢"}
            </div>

            <div className="text-center mb-4">
              <p className="text-sm text-neutral-300 mb-3">¿Tienes dudas sobre tu pedido?</p>
              <a
                href="https://wa.me/56940873865"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 rounded-full bg-[#25D366] px-6 py-3 font-medium text-black hover:bg-[#20bd5a] transition-colors"
              >
                <FaWhatsapp aria-hidden="true" />
                Contactar por WhatsApp
              </a>
            </div>

            <div className="flex justify-center">
              <button 
                onClick={() => {
                  submittingRef.current = false;
                  setShowOrderModal(false);
                }}
                className="px-6 py-3 rounded-full font-medium text-white bg-[#D1933E] hover:bg-[#b87a32] shadow-lg transition-colors"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
