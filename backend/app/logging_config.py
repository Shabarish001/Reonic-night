import logging


def setup_logging(level: str = "INFO") -> None:
    """Plain structured-ish logging. Never log request bodies, notes, filenames or secrets."""
    logging.basicConfig(
        level=getattr(logging, level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
        force=True,
    )
    logging.getLogger("httpx").setLevel(logging.WARNING)  # httpx logs full URLs
