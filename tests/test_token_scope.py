import time
import jwt
import pytest
from fastapi import HTTPException
from starlette.requests import Request
from app import security


@pytest.mark.parametrize('scope', [None, 7, {}, ['other:access'], ['healthcare:access', None]])
def test_malformed_or_wrong_scope_is_rejected_before_database(scope):
    now = int(time.time())
    token = jwt.encode({'iss': security.IDP_ISSUER, 'aud': security.OAUTH_CLIENT_ID,
        'client_id': security.OAUTH_CLIENT_ID, 'sub': 'scope-test', 'scope': scope,
        'iat': now, 'exp': now+60}, security.JWT_SECRET, algorithm='HS256')
    request = Request({'type': 'http', 'method': 'GET', 'headers': [
        (b'cookie', f'{security.ACCESS_COOKIE}={token}'.encode())]})
    with pytest.raises(HTTPException) as error:
        security.current_user(request)
    assert error.value.status_code == (401 if scope is None else 403)
