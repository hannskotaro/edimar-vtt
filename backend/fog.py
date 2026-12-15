import uuid
from typing import Annotated, Any, Literal

from pydantic import BaseModel, Field, model_validator

Coordinate = Annotated[int, Field(ge=0, le=100_000)]
Distance = Annotated[int, Field(ge=0, le=10_000)]
Percent = Annotated[int, Field(ge=0, le=100)]
Color = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]


class MapPoint(BaseModel):
    x: Coordinate
    y: Coordinate


class FogAreaIn(MapPoint):
    width: int = Field(gt=0, le=100_000)
    height: int = Field(gt=0, le=100_000)
    hide_background: bool


class Viewport(BaseModel):
    viewport_width: int = Field(gt=0, le=100_000)
    viewport_height: int = Field(gt=0, le=100_000)


class FogSettings(BaseModel):
    enabled: bool
    ambient: Percent
    color: Color
    opacity: Percent
    gm_opacity: Percent


class BarrierIn(BaseModel):
    a: MapPoint
    b: MapPoint
    kind: Literal["wall", "door", "window"]
    open: bool = False

    @model_validator(mode="after")
    def validate_segment(self):
        if self.a == self.b or (self.open and self.kind != "door"):
            raise ValueError("Barreira inválida")
        return self


class LightIn(MapPoint):
    radius: int = Field(gt=0, le=10_000)
    color: Color
    enabled: bool


class TokenVision(BaseModel):
    owner: str = Field(max_length=100)
    range: Distance
    angle: int = Field(ge=1, le=360)
    direction: int = Field(ge=0, lt=360)
    darkvision: Distance
    tremorsense: Distance
    see_invisible: bool


class AddArea(Viewport):
    action: Literal["add"]
    area: FogAreaIn


class EditArea(BaseModel):
    action: Literal["edit"]
    id: str
    hide_background: bool


class RemoveArea(BaseModel):
    action: Literal["remove"]
    id: str


class UpdateSettings(Viewport):
    action: Literal["settings"]
    settings: FogSettings


class SaveBarrier(Viewport):
    action: Literal["barrier"]
    id: str | None = None
    barrier: BarrierIn


class SaveLight(Viewport):
    action: Literal["light"]
    id: str | None = None
    light: LightIn


class RemoveFeature(BaseModel):
    action: Literal["remove-feature"]
    kind: Literal["barriers", "lights"]
    id: str


class ConfigureVision(BaseModel):
    action: Literal["token"]
    id: str
    vision: TokenVision | None
    invisible: bool


FogChange = Annotated[
    AddArea | EditArea | RemoveArea | UpdateSettings | SaveBarrier | SaveLight | RemoveFeature | ConfigureVision,
    Field(discriminator="action"),
]


class FogFeatureNotFound(Exception):
    pass


def _find(items: list[dict[str, Any]], feature_id: str) -> dict[str, Any]:
    for item in items:
        if item["id"] == feature_id:
            return item
    raise FogFeatureNotFound


def apply_fog_change(
    fog: dict[str, Any] | None, tokens: list[dict[str, Any]], change: FogChange
) -> dict[str, Any] | None:
    if isinstance(change, ConfigureVision):
        token = _find(tokens, change.id)
        token["vision"] = change.vision.model_dump() if change.vision else None
        token["invisible"] = change.invisible
        return fog

    if fog is None:
        if not isinstance(change, Viewport):
            raise FogFeatureNotFound
        fog = {
            "viewport_width": change.viewport_width,
            "viewport_height": change.viewport_height,
            "areas": [],
        }

    if isinstance(change, AddArea):
        fog["areas"].append({"id": uuid.uuid4().hex, **change.area.model_dump()})
    elif isinstance(change, EditArea):
        _find(fog["areas"], change.id)["hide_background"] = change.hide_background
    elif isinstance(change, RemoveArea):
        fog["areas"].remove(_find(fog["areas"], change.id))
    elif isinstance(change, UpdateSettings):
        fog["settings"] = change.settings.model_dump()
    elif isinstance(change, RemoveFeature):
        items = fog.get(change.kind, [])
        items.remove(_find(items, change.id))
    else:
        key, feature = ("barriers", change.barrier) if isinstance(change, SaveBarrier) else ("lights", change.light)
        items = fog.setdefault(key, [])
        if change.id is None:
            items.append({"id": uuid.uuid4().hex, **feature.model_dump()})
        else:
            _find(items, change.id).update(feature.model_dump())

    if not any(fog.get(key) for key in ("areas", "settings", "barriers", "lights")):
        return None
    return fog
