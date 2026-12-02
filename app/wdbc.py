"""Artifact loading and WDBC inference shared by both services."""
import hashlib
import json
from pathlib import Path

import joblib
import sklearn
from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[1]


def load_models(state):
    metadata_path = ROOT / "artifacts/metadata.json"
    try:
        current_meta = json.loads(metadata_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        current_meta = {}
    required = [
        ROOT / "artifacts" / "models" / key / "deployment.joblib"
        for key in ("SVM_LINEAR", "SVM_RBF", "SVM_POLY", "SVM_SIGMOID")
    ]
    if len(current_meta.get("models", {})) != 4 or not all(path.is_file() for path in required):
        raise RuntimeError("Thiếu artifact WDBC. Chạy workflow Train model artifacts trước khi triển khai.")
    meta = current_meta
    if meta["sklearn_version"] != sklearn.__version__:
        raise RuntimeError("Phiên bản scikit-learn khác môi trường tạo artifact.")
    loaded, metadata_by_key = {}, {}
    for key, item in meta["models"].items():
        path = ROOT / "artifacts" / "models" / key / "deployment.joblib"
        if hashlib.sha256(path.read_bytes()).hexdigest() != item["deployment_sha256"]:
            raise RuntimeError(f"Artifact {key} không khớp checksum metadata.")
        model = joblib.load(path)
        if list(model.feature_names_in_) != meta["feature_names"]:
            raise RuntimeError(f"Thứ tự/tên đặc trưng không khớp model {key}.")
        if list(model.classes_) != [0, 1]:
            raise RuntimeError(f"Ánh xạ nhãn model {key} không hợp lệ.")
        loaded[key] = model
        metadata_by_key[key] = item
    default_key = meta["default_model"]
    state.models = loaded
    state.model_metadata = metadata_by_key
    state.default_model = default_key
    state.model = loaded[default_key]
    state.metadata = {
        **meta,
        "model_name": metadata_by_key[default_key]["model_name"],
        "model_version": metadata_by_key[default_key]["model_version"],
        "metrics": metadata_by_key[default_key]["metrics"],
        "best_params": metadata_by_key[default_key]["best_params"],
    }


def build_vector(payload, metadata):
    import numpy as np
    import pandas as pd
    expected = metadata["feature_names"]
    missing = sorted(set(expected) - set(payload.features))
    extra = sorted(set(payload.features) - set(expected))
    if missing or extra:
        raise HTTPException(422, detail={"missing": missing, "extra": extra})
    try:
        values = np.array([[payload.features[name] for name in expected]], dtype=float)
    except (TypeError, ValueError):
        raise HTTPException(422, "Tất cả 30 đặc trưng phải là số.")
    if not np.isfinite(values).all() or (values < 0).any():
        raise HTTPException(422, "Các đặc trưng phải là số hữu hạn không âm.")
    return pd.DataFrame(values, columns=expected)

def run_prediction(payload, model, metadata):
    x = build_vector(payload, metadata)
    predicted_class = int(model.predict(x)[0])
    probs = {int(c): float(v) for c, v in zip(model.classes_, model.predict_proba(x)[0])}
    return {
        "predicted_class": predicted_class,
        "predicted_label": metadata["class_mapping"][str(predicted_class)],
        "probability_malignant": probs[0], "probability_benign": probs[1],
        "model_key": metadata["model_key"], "model_name": metadata["model_name"],
        "model_version": metadata["model_version"], "warning": metadata["warning"],
    }


def select_model(state, model_key=None):
    key = model_key or state.default_model
    if key not in state.models:
        raise HTTPException(422, "Mô hình không hợp lệ. Chọn một trong 4 biến thể SVM.")
    return key, state.models[key], state.model_metadata[key]


def load_model_for_key(state, model_key):
    """Load exactly one WDBC artifact for an independently deployed model API."""
    import json
    import hashlib
    import sklearn

    if model_key not in ("SVM_LINEAR", "SVM_RBF", "SVM_POLY", "SVM_SIGMOID"):
        raise RuntimeError(f"MODEL_KEY không hợp lệ: {model_key}")
    metadata_path = ROOT / "artifacts/metadata.json"
    try:
        meta = json.loads(metadata_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise RuntimeError("Không đọc được artifacts/metadata.json.") from exc
    if meta.get("sklearn_version") != sklearn.__version__:
        raise RuntimeError("Phiên bản scikit-learn khác môi trường tạo artifact.")
    item = meta.get("models", {}).get(model_key)
    if not item:
        raise RuntimeError(f"Thiếu metadata cho {model_key}.")
    path = ROOT / "artifacts" / "models" / model_key / "deployment.joblib"
    if not path.is_file():
        raise RuntimeError(f"Thiếu deployment artifact cho {model_key}.")
    if hashlib.sha256(path.read_bytes()).hexdigest() != item.get("deployment_sha256"):
        raise RuntimeError(f"Artifact {model_key} không khớp checksum metadata.")
    model = joblib.load(path)
    if list(model.feature_names_in_) != meta["feature_names"]:
        raise RuntimeError(f"Thứ tự/tên đặc trưng không khớp model {model_key}.")
    if list(model.classes_) != [0, 1]:
        raise RuntimeError(f"Ánh xạ nhãn model {model_key} không hợp lệ.")
    state.models = {model_key: model}
    state.model_metadata = {model_key: item}
    state.default_model = model_key
    state.model = model
    state.metadata = {
        **meta,
        "model_name": item["model_name"],
        "model_version": item["model_version"],
        "metrics": item["metrics"],
        "best_params": item["best_params"],
    }
