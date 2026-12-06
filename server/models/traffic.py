from tortoise import fields
from tortoise.models import Model

class Traffic(Model):
    id = fields.IntField(pk=True)
    path = fields.CharField(max_length=255)
    gender = fields.CharField(max_length=255)
    age = fields.CharField(max_length=255)
    created_at = fields.DatetimeField(auto_now_add=True)
    created_by = fields.CharField(max_length=255)
    updated_at = fields.DatetimeField(auto_now=True)
    updated_by = fields.CharField(max_length=255)
    
    class Meta:
        table = "traffic"
        