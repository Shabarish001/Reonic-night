import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger(__name__)


class AppError(Exception):
    status_code = 400
    code = "bad_request"

    def __init__(self, message: str, *, details=None, code: str | None = None, status_code: int | None = None):
        super().__init__(message)
        self.message = message
        self.details = details
        if code:
            self.code = code
        if status_code:
            self.status_code = status_code


class NotFoundError(AppError):
    status_code = 404
    code = "not_found"


class InvalidInputError(AppError):
    status_code = 422
    code = "invalid_input"


class UnauthorizedError(AppError):
    status_code = 401
    code = "unauthorized"


class UpstreamError(AppError):
    """Supabase or other external dependency failed."""
    status_code = 502
    code = "upstream_error"


FRONTEND_PREFIXES = ("/api/surveys", "/api/template")


def _body(code: str, message: str, details=None, request: Request | None = None) -> dict:
    if request is not None and request.url.path.startswith(FRONTEND_PREFIXES):
        # Frontend contract (src/contract/schemas.ts ApiError): {"error": "<message>"}
        return {"error": message, "code": code, "details": details}
    return {"error": {"code": code, "message": message, "details": details}}


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(request: Request, exc: AppError):
        if exc.status_code >= 500:
            log.error("%s: %s", exc.code, exc.message)
        return JSONResponse(_body(exc.code, exc.message, exc.details, request), status_code=exc.status_code)

    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, exc: RequestValidationError):
        # Report location and message only; never echo submitted input values.
        details = [{"loc": list(e["loc"]), "msg": e["msg"], "type": e["type"]} for e in exc.errors()]
        return JSONResponse(_body("validation_error", "Request validation failed", details, request), status_code=422)

    @app.exception_handler(StarletteHTTPException)
    async def _http(request: Request, exc: StarletteHTTPException):
        return JSONResponse(_body("http_error", str(exc.detail), None, request), status_code=exc.status_code)

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception):
        log.exception("Unhandled error")
        return JSONResponse(_body("internal_error", "Internal server error", None, request), status_code=500)

