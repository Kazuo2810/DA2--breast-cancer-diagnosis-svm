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
    monkeypatch.setenv('WDBC_MODEL_API_TOKEN', 'gateway-test-token')
    def post(*args, **kwargs):
        if error: raise error
        return response
    monkeypatch.setattr(wdbc_client.httpx, 'post', post)
    with pytest.raises(HTTPException) as result:
        wdbc_client.request_model('/predict', {'model_key': 'SVM_RBF'})
    assert result.value.status_code == status
    assert 'private' not in result.value.detail


@pytest.mark.parametrize('variant', ['valid', 'wrong_count', 'wrong_model'])
def test_batch_contract_keeps_existing_batch_feature(monkeypatch, variant):
    monkeypatch.setenv('WDBC_MODEL_API_URL', 'https://model.example')
    prediction = {'model_key': 'SVM_RBF', 'model_name': 'RBF', 'model_version': 'v1',
        'warning': 'research only', 'predicted_class': 1, 'predicted_label': 'benign',
        'probability_malignant': .2, 'probability_benign': .8}
    if variant == 'wrong_model': prediction['model_key'] = 'SVM_LINEAR'
    body = {'items': [] if variant == 'wrong_count' else [prediction]}
    monkeypatch.setattr(wdbc_client.httpx, 'post', lambda *args, **kw: httpx.Response(200, json=body))
    payload = {'rows': [{'model_key': 'SVM_RBF', 'features': {}}]}
    if variant == 'valid':
        assert wdbc_client.request_model('/predict/batch', payload) == body
    else:
        with pytest.raises(HTTPException) as result:
            wdbc_client.request_model('/predict/batch', payload)
        assert result.value.status_code == 502


def test_gateway_requires_service_token(monkeypatch):
    monkeypatch.setenv('WDBC_MODEL_API_URL', 'https://model.example')
    monkeypatch.delenv('WDBC_MODEL_API_TOKEN', raising=False)
    with pytest.raises(HTTPException) as result:
        wdbc_client.request_model('/predict', {'model_key': 'SVM_RBF'})
    assert result.value.status_code == 503
