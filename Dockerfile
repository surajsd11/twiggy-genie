FROM python:3.14-slim
WORKDIR /app
COPY requirements.txt ./
RUN python -m pip install --no-cache-dir -r requirements.txt && mkdir /data && chown 1000:1000 /data
COPY server.py dishes.json restaurants.json evaluation*.json ./
COPY twiggy/ ./twiggy/
COPY public/ ./public/
ENV HOST=0.0.0.0 PORT=4173 DB_PATH=/data/twiggy.db PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
USER 1000:1000
EXPOSE 4173
CMD ["python","server.py"]
