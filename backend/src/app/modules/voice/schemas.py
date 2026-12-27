from typing import Literal

from pydantic import BaseModel

WelcomePeriod = Literal["morning", "afternoon", "evening", "night"]


class VoiceOption(BaseModel):
    id: str
    label: str
    style: str


class WelcomeCue(BaseModel):
    id: str
    target_href: str
    text: str
    start_sec: float
    end_sec: float


class WelcomeGuideResponse(BaseModel):
    greeting: str
    subtitle: str
    period: WelcomePeriod
    script_text: str
    cues: list[WelcomeCue]
    voice_id: str
    voice_label: str
    voice_guide_enabled: bool
    bgm_enabled: bool
    bgm_url: str | None = None
    audio_url: str
    voices: list[VoiceOption]
    wiki_page_count: int
    video_count: int


class CustomBgmResponse(BaseModel):
    has_custom_bgm: bool
    bgm_url: str | None = None
