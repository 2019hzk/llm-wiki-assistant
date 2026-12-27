"use client";

import { HuangCinemaMenu } from "@/components/HuangCinemaMenu";
import { useWelcomeGuideQuery } from "@/features/voice/queries";

export default function WelcomePage() {
  const { data: guide } = useWelcomeGuideQuery();
  return <HuangCinemaMenu guide={guide} />;
}
