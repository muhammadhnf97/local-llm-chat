import asyncio
import random
from datetime import datetime, timedelta
from pathlib import Path

from tortoise import Tortoise

from database.db import DB_URL
from models.traffic import Traffic

BASE_DIR = Path(__file__).parent
DATASET_DIR = BASE_DIR / "dataset"
LIST_FILES = ["train_list.txt", "val_list.txt", "test_list.txt"]

START_TIME = datetime.now().astimezone().replace(hour=10, minute=0, second=0, microsecond=0)


def parse_label(label: str) -> tuple[str, str]:
    male, female, adult, child = map(int, label.split(","))
    return ("male" if male else "female", "adult" if adult else "child")


async def main():
    await Tortoise.init(db_url=DB_URL, modules={"models": ["models"]})
    await Tortoise.generate_schemas()
    await Traffic.all().delete()

    timestamp = START_TIME
    count = 0
    for list_file in LIST_FILES:
        for line in (DATASET_DIR / list_file).read_text().splitlines():
            if not line.strip():
                continue
            path, label = line.split("\t")
            gender, age = parse_label(label)

            timestamp += timedelta(seconds=random.randint(120, 420))
            record = await Traffic.create(
                path=f"image/{Path(path).name}",
                gender=gender,
                age=age,
                created_by="system",
                updated_by="system",
            )
            await Traffic.filter(id=record.id).update(
                created_at=timestamp, updated_at=timestamp
            )
            count += 1

    await Tortoise.close_connections()
    print(f"Inserted {count} records into traffic table")


if __name__ == "__main__":
    asyncio.run(main())
