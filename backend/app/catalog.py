from dataclasses import dataclass

MULTILINGUAL_LANGUAGES = ("en", "hu", "ro")


@dataclass(frozen=True)
class ModelInfo:
    id: str
    filename: str
    size_mb: int
    languages: tuple[str, ...]
    description: str

    def download_url(self, repo_id: str) -> str:
        return f"https://huggingface.co/{repo_id}/resolve/main/{self.filename}"


def _ml(id: str, filename: str, size_mb: int, description: str) -> ModelInfo:
    return ModelInfo(id, filename, size_mb, MULTILINGUAL_LANGUAGES, description)


def _en(id: str, filename: str, size_mb: int, description: str) -> ModelInfo:
    return ModelInfo(id, filename, size_mb, ("en",), description)


MODEL_CATALOG: tuple[ModelInfo, ...] = (
    _ml("tiny", "ggml-tiny.bin", 75, "Tiny multilingual model, fastest, lowest accuracy (en/hu/ro)"),
    _en("tiny.en", "ggml-tiny.en.bin", 75, "Tiny English-only model, fastest"),
    _ml("base", "ggml-base.bin", 142, "Base multilingual model (en/hu/ro)"),
    _en("base.en", "ggml-base.en.bin", 142, "Base English-only model"),
    _ml("base-q8_0", "ggml-base-q8_0.bin", 85, "Base multilingual, 8-bit quantized (en/hu/ro)"),
    _ml("small", "ggml-small.bin", 466, "Small multilingual model (en/hu/ro)"),
    _en("small.en", "ggml-small.en.bin", 466, "Small English-only model"),
    _ml("small-q8_0", "ggml-small-q8_0.bin", 280, "Small multilingual, 8-bit quantized (en/hu/ro)"),
    _ml("medium", "ggml-medium.bin", 1500, "Medium multilingual model (en/hu/ro)"),
    _ml("medium-q8_0", "ggml-medium-q8_0.bin", 880, "Medium multilingual, 8-bit quantized (en/hu/ro)"),
    _ml("large-v3-turbo", "ggml-large-v3-turbo.bin", 1620, "Large-v3-turbo multilingual, best speed/accuracy balance (en/hu/ro)"),
    _ml("large-v3-turbo-q8_0", "ggml-large-v3-turbo-q8_0.bin", 980, "Large-v3-turbo multilingual, 8-bit quantized (en/hu/ro)"),
    _ml("large-v3", "ggml-large-v3.bin", 3090, "Largest multilingual model, highest accuracy (en/hu/ro)"),
)


def get_model(model_id: str) -> ModelInfo | None:
    for model in MODEL_CATALOG:
        if model.id == model_id:
            return model
    return None
