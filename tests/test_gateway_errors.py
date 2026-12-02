import httpx
import pytest
from fastapi import HTTPException
from app import wdbc_client


@pytest.mark.parametrize('response,error,status', [
    (httpx.Response(200, text='broken JSON'), None, 502),
    (httpx.Response(200, json={'predicted_class': 0}), None, 502),
    (httpx.Response(422, text='private error'), None, 422),
    (httpx.Response(500, text='private traceback'), None, 502),
    (None, httpx.ReadTimeout('private timeout detail'), 504),
    (None, httpx.ConnectError('private network detail'), 503),
])
def test_gateway_rejects_upstream_failure(monkeypatch, response, error, status):
    monkeypatch.setenv('WDBC_MODEL_API_URL', 'https://model.example')
    def post(*args, **kwargs):
        if error: raise error
        return response
    monkeypatch.setattr(wdbc_client.httpx, 'post', post)
    with pytest.raises(HTTPException) as result:
        wdbc_client.request_model('/predict', {'model_key': 'SVM_RBF'})
    assert result.value.status_code == status
    assert 'private' not in result.value.detail
