from fastapi import FastAPI, APIRouter, HTTPException
from fastapi.responses import JSONResponse
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
import os
import logging
from pathlib import Path
from pydantic import BaseModel, Field
from typing import List, Optional
import uuid
from datetime import datetime
import socketio

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

# MongoDB connection
mongo_url = os.environ['MONGO_URL']
client = AsyncIOMotorClient(mongo_url)
db = client[os.environ['DB_NAME']]

# Socket.IO setup
sio = socketio.AsyncServer(
    async_mode='asgi',
    cors_allowed_origins='*',
    logger=True,
    engineio_logger=True
)

# Create the main app
app = FastAPI()

# Create a router with the /api prefix
api_router = APIRouter(prefix="/api")

# Models
class ChatMessage(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    username: str
    text: str
    profile_pic: Optional[str] = None  # base64 image
    location: Optional[str] = None
    order: int = 0
    timestamp: datetime = Field(default_factory=datetime.utcnow)

class ChatMessageCreate(BaseModel):
    username: str
    text: str
    profile_pic: Optional[str] = None
    location: Optional[str] = None
    order: Optional[int] = 0

class ChatMessageUpdate(BaseModel):
    username: Optional[str] = None
    text: Optional[str] = None
    profile_pic: Optional[str] = None
    location: Optional[str] = None
    order: Optional[int] = None

class AppSettings(BaseModel):
    id: str = "app_settings"
    viewer_count: int = 0
    message_speed: float = 3.0  # seconds between messages
    loop_enabled: bool = True
    max_join_requests: int = 10  # Maximum join requests to accept
    timestamp: datetime = Field(default_factory=datetime.utcnow)

class AppSettingsUpdate(BaseModel):
    viewer_count: Optional[int] = None
    message_speed: Optional[float] = None
    loop_enabled: Optional[bool] = None
    max_join_requests: Optional[int] = None


class JoinRequest(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    username: str
    profile_pic: Optional[str] = None  # base64 image
    status: str = "pending"  # pending, approved, denied
    timestamp: datetime = Field(default_factory=datetime.utcnow)

class JoinRequestCreate(BaseModel):
    username: str
    profile_pic: Optional[str] = None

class JoinRequestUpdate(BaseModel):
    status: str  # approved or denied

class StreamerInfo(BaseModel):
    id: str = "streamer_info"
    name: str = "Live Stream"
    profile_pic: Optional[str] = None  # base64 image
    timestamp: datetime = Field(default_factory=datetime.utcnow)

class StreamerInfoUpdate(BaseModel):
    name: Optional[str] = None
    profile_pic: Optional[str] = None


# Socket.IO Events
@sio.event
async def connect(sid, environ):
    logger.info(f"Client connected: {sid}")
    await sio.emit('connection_status', {'status': 'connected', 'sid': sid}, room=sid)

@sio.event
async def disconnect(sid):
    logger.info(f"Client disconnected: {sid}")

# Chat Messages Endpoints
@api_router.get("/messages", response_model=List[ChatMessage])
async def get_messages():
    messages = await db.chat_messages.find().sort("order", 1).to_list(1000)
    return [ChatMessage(**msg) for msg in messages]

@api_router.post("/messages", response_model=ChatMessage)
async def create_message(message: ChatMessageCreate):
    msg_dict = message.dict()
    msg_obj = ChatMessage(**msg_dict)
    await db.chat_messages.insert_one(msg_obj.dict())
    
    # Broadcast new message via WebSocket
    await sio.emit('new_message', msg_obj.dict())
    
    return msg_obj

@api_router.put("/messages/{message_id}", response_model=ChatMessage)
async def update_message(message_id: str, update: ChatMessageUpdate):
    existing = await db.chat_messages.find_one({"id": message_id})
    if not existing:
        raise HTTPException(status_code=404, detail="Message not found")
    
    update_data = {k: v for k, v in update.dict().items() if v is not None}
    update_data["timestamp"] = datetime.utcnow()
    
    await db.chat_messages.update_one({"id": message_id}, {"$set": update_data})
    
    updated = await db.chat_messages.find_one({"id": message_id})
    updated_obj = ChatMessage(**updated)
    
    # Broadcast update via WebSocket
    await sio.emit('message_updated', updated_obj.dict())
    
    return updated_obj

@api_router.delete("/messages/{message_id}")
async def delete_message(message_id: str):
    result = await db.chat_messages.delete_one({"id": message_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Message not found")
    
    # Broadcast deletion via WebSocket
    await sio.emit('message_deleted', {'id': message_id})
    
    return {"status": "deleted", "id": message_id}

# Settings Endpoints
@api_router.get("/settings", response_model=AppSettings)
async def get_settings():
    settings = await db.app_settings.find_one({"id": "app_settings"})
    if not settings:
        # Create default settings
        default_settings = AppSettings()
        await db.app_settings.insert_one(default_settings.dict())
        return default_settings
    return AppSettings(**settings)

@api_router.put("/settings", response_model=AppSettings)
async def update_settings(update: AppSettingsUpdate):
    existing = await db.app_settings.find_one({"id": "app_settings"})
    if not existing:
        # Create if doesn't exist
        new_settings = AppSettings(**update.dict(exclude_none=True))
        await db.app_settings.insert_one(new_settings.dict())
        await sio.emit('settings_updated', new_settings.dict())
        return new_settings
    
    update_data = {k: v for k, v in update.dict().items() if v is not None}
    update_data["timestamp"] = datetime.utcnow()
    
    await db.app_settings.update_one({"id": "app_settings"}, {"$set": update_data})
    
    updated = await db.app_settings.find_one({"id": "app_settings"})
    updated_obj = AppSettings(**updated)
    
    # Broadcast settings update via WebSocket
    await sio.emit('settings_updated', updated_obj.dict())
    
    return updated_obj


# Join Request Endpoints
@api_router.get("/join-requests", response_model=List[JoinRequest])
async def get_join_requests():
    requests = await db.join_requests.find().sort("timestamp", -1).to_list(1000)
    return [JoinRequest(**req) for req in requests]

@api_router.post("/join-requests", response_model=JoinRequest)
async def create_join_request(request: JoinRequestCreate):
    req_dict = request.dict()
    req_obj = JoinRequest(**req_dict)
    await db.join_requests.insert_one(req_obj.dict())
    
    # Broadcast new join request via WebSocket
    await sio.emit('new_join_request', req_obj.dict())
    
    return req_obj

@api_router.put("/join-requests/{request_id}", response_model=JoinRequest)
async def update_join_request(request_id: str, update: JoinRequestUpdate):
    existing = await db.join_requests.find_one({"id": request_id})
    if not existing:
        raise HTTPException(status_code=404, detail="Join request not found")
    
    update_data = {"status": update.status, "timestamp": datetime.utcnow()}
    
    await db.join_requests.update_one({"id": request_id}, {"$set": update_data})
    
    updated = await db.join_requests.find_one({"id": request_id})
    updated_obj = JoinRequest(**updated)
    
    # Broadcast update via WebSocket
    await sio.emit('join_request_updated', updated_obj.dict())
    
    return updated_obj

@api_router.delete("/join-requests/{request_id}")
async def delete_join_request(request_id: str):
    result = await db.join_requests.delete_one({"id": request_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Join request not found")
    
    return {"status": "deleted", "id": request_id}


# Streamer Info Endpoints
@api_router.get("/streamer", response_model=StreamerInfo)
async def get_streamer_info():
    streamer = await db.streamer_info.find_one({"id": "streamer_info"})
    if not streamer:
        # Create default streamer info
        default_streamer = StreamerInfo()
        await db.streamer_info.insert_one(default_streamer.dict())
        return default_streamer
    return StreamerInfo(**streamer)

@api_router.put("/streamer", response_model=StreamerInfo)
async def update_streamer_info(update: StreamerInfoUpdate):
    existing = await db.streamer_info.find_one({"id": "streamer_info"})
    if not existing:
        # Create if doesn't exist
        new_streamer = StreamerInfo(**update.dict(exclude_none=True))
        await db.streamer_info.insert_one(new_streamer.dict())
        await sio.emit('streamer_updated', new_streamer.dict())
        return new_streamer
    
    update_data = {k: v for k, v in update.dict().items() if v is not None}
    update_data["timestamp"] = datetime.utcnow()
    
    await db.streamer_info.update_one({"id": "streamer_info"}, {"$set": update_data})
    
    updated = await db.streamer_info.find_one({"id": "streamer_info"})
    updated_obj = StreamerInfo(**updated)
    
    # Broadcast streamer update via WebSocket
    await sio.emit('streamer_updated', updated_obj.dict())
    
    return updated_obj

# Initialize with sample data
@api_router.post("/initialize")
async def initialize_data():
    # Check if data already exists
    existing_messages = await db.chat_messages.count_documents({})
    if existing_messages > 0:
        return {"status": "already_initialized", "message_count": existing_messages}
    
    # Sample messages without location
    sample_messages = [
        {"username": "sarah_jones", "text": "This is amazing! 🔥", "order": 0},
        {"username": "mike_photography", "text": "Love the vibes!", "order": 1},
        {"username": "emma_travels", "text": "Can't wait for more content!", "order": 2},
        {"username": "alex_fitness", "text": "You're killing it! 💪", "order": 3},
        {"username": "lisa_music", "text": "Best stream ever!", "order": 4},
        {"username": "david_tech", "text": "This is so cool!", "order": 5},
        {"username": "rachel_art", "text": "Amazing energy! ✨", "order": 6},
        {"username": "tom_chef", "text": "Keep it going!", "order": 7},
    ]
    
    messages_to_insert = []
    for msg_data in sample_messages:
        msg = ChatMessage(**msg_data)
        messages_to_insert.append(msg.dict())
    
    await db.chat_messages.insert_many(messages_to_insert)
    
    return {"status": "initialized", "message_count": len(messages_to_insert)}

# Health check
@api_router.get("/")
async def root():
    return {"message": "Instagram Live Simulator API", "status": "running"}

# Include the router in the main app
app.include_router(api_router)

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount Socket.IO
socket_app = socketio.ASGIApp(
    sio,
    other_asgi_app=app,
    socketio_path='/socket.io'
)

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()

# Export the socket_app as the main app
app = socket_app