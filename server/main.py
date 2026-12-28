from fastapi import FastAPI

from database.db import register_db
from routers.chat import router as chat_router
from routers.models import router as models_router
from routers.personas import router as personas_router
from routers.settings import router as settings_router

app = FastAPI(
    title="PicLabel API",
    description="Local-first LLM chat backend with hybrid RAG memory",
    version="0.1.0",
)

register_db(app)

app.include_router(chat_router)
app.include_router(models_router)
app.include_router(personas_router)
app.include_router(settings_router)


@app.get("/")
def read_root():
    return {"Hello": "World"}
