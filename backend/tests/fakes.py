"""Scripted provider fakes for pipeline tests (no network)."""
import asyncio

from app.models.contracts import ImageExtraction, RawObservation, ReconOutput, TextExtraction
from app.providers.base import ProviderError, StructuredResult, Transcript, TranscriptSegment, Usage


def img(image_type="fuse board", quality="good", obs=(("Main fuse marked 63A", "63A"),), issues=()):
    return ImageExtraction(
        image_type=image_type,
        image_quality=quality,
        observations=[RawObservation(statement=s, quote=q) for s, q in obs],
        issues=list(issues),
    )


class FakeProvider:
    """Returns scripted results keyed by call order or a callable; tracks concurrency."""

    def __init__(self, image_results=None, text_result=None, delay=0.0, fail_on=(), recon_result=None, recon_fail=False):
        self.recon_result, self.recon_fail, self.recon_calls = recon_result or ReconOutput(), recon_fail, 0
        self.image_results = list(image_results or [])
        self.text_result = text_result or TextExtraction(observations=[])
        self.delay = delay
        self.fail_on = set(fail_on)  # indexes of image calls that raise
        self.calls = 0
        self.active = 0
        self.max_active = 0
        self.systems: list[str] = []
        self.user_texts: list[str] = []

    async def extract_structured(self, *, system, user_text, images, response_model, max_tokens=None):
        i = self.calls
        self.calls += 1
        self.active += 1
        self.max_active = max(self.max_active, self.active)
        self.systems.append(system)
        self.user_texts.append(user_text)
        try:
            if response_model is ReconOutput:
                self.recon_calls += 1
                if self.recon_fail:
                    raise ProviderError("invalid_output", "scripted")
                return StructuredResult(self.recon_result, Usage(input_tokens=50, output_tokens=20))
            await asyncio.sleep(self.delay)
            if response_model is TextExtraction:
                return StructuredResult(self.text_result, Usage(input_tokens=10, output_tokens=5))
            if i in self.fail_on:
                raise ProviderError("timeout", "scripted timeout")
            value = self.image_results[i % len(self.image_results)] if self.image_results else img()
            return StructuredResult(value, Usage(input_tokens=100, output_tokens=40))
        finally:
            self.active -= 1


class FakeSpeech:
    def __init__(self, text="The boiler is about ten years old", fail=False):
        self.text, self.fail = text, fail

    async def transcribe(self, audio, mime_type, filename):
        if self.fail:
            raise ProviderError("upstream", "scripted")
        return Transcript(self.text, [TranscriptSegment(1.5, 4.0, self.text)])


