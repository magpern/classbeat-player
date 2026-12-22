"""The device's own row, for the app (ADR 0002, sections 3 and 6).

A device token reads its own row and the opaque id of the account it is paired to, and may revoke
itself. It reads nothing else of the account here: not its email, not its other devices, not its
sources. The id is the one `auth_enter_device` took from the token's own row, never from the
request. It is an identifier, not a credential: nothing accepts it as proof, and it is not logged.
"""

from __future__ import annotations

from fastapi import APIRouter, Response
from fastapi.responses import JSONResponse

from player_backend.db import devices
from player_backend.http_errors import ApiError
from player_backend.player_api.deps import DeviceToken
from player_backend.site.deps import TheCaller

router = APIRouter(prefix="/api/player")


@router.get("/device")
def own_device(context: DeviceToken) -> JSONResponse:
    device = devices.own_device(context)
    if device is None:
        raise ApiError(404, "not_found")
    return JSONResponse(
        {
            "device": {
                "name": device.name,
                "platform": device.platform,
                "version": device.version,
                "paired_at": device.paired_at.isoformat(),
            },
            "account_id": str(context.account_id),
        }
    )


@router.delete("/device")
def revoke_own_device(context: DeviceToken, who: TheCaller) -> Response:
    """The app revokes its own token: it stops working with the next request."""
    devices.revoke(context, context.credential_id, who.info)
    return Response(status_code=204)
