"""刀8 · 交错 ESC 序列禁双写正式区。

探针不下正式区，只回读同槽唯一落账的三面同源状态。
payload 可给 frame_hex / sample_id；默认取样本 QY-ESC-CROSS-08。
"""

from cobsquay.slot import service as slot_service
from cobsquay.stuffing.cut_base import pending_response

CUT_ID = 8
TITLE = "交错ESC双写"


def handle(payload: dict | None = None) -> dict:
    sample = slot_service.sample_descriptor()
    status = slot_service.status_summary()
    faces = status["faces"]
    face_ok = all(f["status"] == "ok" for f in faces)
    return {
        "status": "ok" if face_ok else "warn",
        "cut_id": CUT_ID,
        "title": TITLE,
        "writes_formal": False,
        "sample_id": sample["sample_id"],
        "slot_key": sample["slot_key"],
        "esc_seam": sample["esc_seam"],
        "twin_slots": status["twin_slots"],
        "pending_drafts": status["pending_drafts"],
        "faces": faces,
        "consistent": status["consistent"],
        "detail": "交错 ESC 同槽仅留一笔；防双写三面同源",
    }
