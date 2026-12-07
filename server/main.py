from fastapi import FastAPI

from database.db import register_db
from routers.chat import router as chat_router
from routers.traffic import router as traffic_router

app = FastAPI()

register_db(app)

app.include_router(chat_router)
app.include_router(traffic_router)


@app.get("/")
def read_root():
    return {"Hello": "World"}
