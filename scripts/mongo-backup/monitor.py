import os
from datetime import datetime, timedelta, timezone

import boto3

BUCKET = os.environ["BACKUP_BUCKET"]
PREFIX = "mongodb/orbital_wallet/"
NAMESPACE = "OrbitalWallet/Backup"
MAX_AGE = timedelta(hours=26)


def handler(event, context):
    s3 = boto3.client("s3")
    backups = (
        item["LastModified"]
        for page in s3.get_paginator("list_objects_v2").paginate(
            Bucket=BUCKET, Prefix=PREFIX, ExpectedBucketOwner=os.environ["BACKUP_OWNER"]
        )
        for item in page.get("Contents", ())
        if item["Size"] > 0 and item["Key"].endswith(".archive.gz")
    )
    latest = max(backups, default=None)
    now = datetime.now(timezone.utc)
    fresh = latest is not None and now - latest <= MAX_AGE

    cloudwatch = boto3.client("cloudwatch")
    cloudwatch.put_metric_data(
        Namespace=NAMESPACE,
        MetricData=[{"MetricName": "MongoBackupFresh", "Value": int(fresh), "Unit": "Count"}],
    )
    return {
        "fresh": fresh,
        "latest": latest.isoformat() if latest is not None else None,
    }
