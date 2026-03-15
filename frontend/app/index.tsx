import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  TextInput,
  StatusBar,
  Animated,
  Dimensions,
  Platform,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import BottomSheet, { BottomSheetView, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { io, Socket } from 'socket.io-client';
import { CameraView, useCameraPermissions } from 'expo-camera';

const { height, width } = Dimensions.get('window');
const EXPO_PUBLIC_BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL;

interface ChatMessage {
  id: string;
  username: string;
  text: string;
  order: number;
  timestamp: string;
  approved?: boolean;
}

interface JoinRequest {
  id: string;
  username: string;
  timestamp: string;
  status: 'pending' | 'approved' | 'denied';
}

interface AppSettings {
  id: string;
  viewer_count: number;
  message_speed: number;
  loop_enabled: boolean;
  timestamp: string;
}

export default function InstagramLive() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [displayedMessages, setDisplayedMessages] = useState<ChatMessage[]>([]);
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    id: 'app_settings',
    viewer_count: 1247,
    message_speed: 3.0,
    loop_enabled: true,
    timestamp: new Date().toISOString(),
  });
  const [hearts, setHearts] = useState<{ id: string; animation: Animated.Value }[]>([]);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [facing, setFacing] = useState<'front' | 'back'>('front');
  const [isLive, setIsLive] = useState(false);
  
  // Admin panel states
  const [newUsername, setNewUsername] = useState('');
  const [newMessage, setNewMessage] = useState('');
  const [editingMessage, setEditingMessage] = useState<ChatMessage | null>(null);
  const [viewerCountInput, setViewerCountInput] = useState('');
  const [showJoinRequests, setShowJoinRequests] = useState(false);
  
  const bottomSheetRef = useRef<BottomSheet>(null);
  const chatScrollRef = useRef<ScrollView>(null);
  const messageIndexRef = useRef(0);
  const messageIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // Initialize
  useEffect(() => {
    initializeApp();
    setupWebSocket();
    
    return () => {
      if (messageIntervalRef.current) {
        clearInterval(messageIntervalRef.current);
      }
      if (socket) {
        socket.disconnect();
      }
    };
  }, []);

  const setupWebSocket = () => {
    const newSocket = io(EXPO_PUBLIC_BACKEND_URL || '', {
      transports: ['websocket'],
      path: '/socket.io',
    });

    newSocket.on('connect', () => {
      console.log('WebSocket connected');
    });

    newSocket.on('new_message', (message: ChatMessage) => {
      setMessages(prev => [...prev, message].sort((a, b) => a.order - b.order));
    });

    newSocket.on('message_updated', (message: ChatMessage) => {
      setMessages(prev => prev.map(m => m.id === message.id ? message : m));
    });

    newSocket.on('message_deleted', ({ id }: { id: string }) => {
      setMessages(prev => prev.filter(m => m.id !== id));
    });

    newSocket.on('settings_updated', (updatedSettings: AppSettings) => {
      setSettings(updatedSettings);
    });

    newSocket.on('new_join_request', (request: JoinRequest) => {
      setJoinRequests(prev => [...prev, request]);
    });

    newSocket.on('join_request_updated', (request: JoinRequest) => {
      setJoinRequests(prev => prev.map(r => r.id === request.id ? request : r));
    });

    newSocket.on('disconnect', () => {
      console.log('WebSocket disconnected');
    });

    setSocket(newSocket);
  };

  const initializeApp = async () => {
    try {
      // Initialize sample data
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/initialize`, {
        method: 'POST',
      });
      
      // Fetch messages
      const messagesRes = await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/messages`);
      const messagesData = await messagesRes.json();
      setMessages(messagesData);
      
      // Fetch settings
      const settingsRes = await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/settings`);
      const settingsData = await settingsRes.json();
      setSettings(settingsData);
      setViewerCountInput(settingsData.viewer_count.toString());
    } catch (error) {
      console.error('Error initializing app:', error);
    }
  };

  // Message loop effect
  useEffect(() => {
    if (messages.length === 0 || !settings.loop_enabled) return;

    if (messageIntervalRef.current) {
      clearInterval(messageIntervalRef.current);
    }

    messageIntervalRef.current = setInterval(() => {
      const nextMessage = messages[messageIndexRef.current % messages.length];
      setDisplayedMessages(prev => [...prev.slice(-4), nextMessage]);
      messageIndexRef.current += 1;
    }, settings.message_speed * 1000);

    return () => {
      if (messageIntervalRef.current) {
        clearInterval(messageIntervalRef.current);
      }
    };
  }, [messages, settings.loop_enabled, settings.message_speed]);

  // Heart animation
  const createHeart = () => {
    const id = Date.now().toString();
    const animation = new Animated.Value(0);
    
    setHearts(prev => [...prev, { id, animation }]);
    
    Animated.timing(animation, {
      toValue: 1,
      duration: 2000,
      useNativeDriver: true,
    }).start(() => {
      setHearts(prev => prev.filter(h => h.id !== id));
    });
  };

  // Admin functions
  const handleAddMessage = async () => {
    if (!newUsername || !newMessage) {
      Alert.alert('Error', 'Please fill in username and message');
      return;
    }
    
    try {
      const response = await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: newUsername,
          text: newMessage,
          order: messages.length,
        }),
      });
      
      if (response.ok) {
        setNewUsername('');
        setNewMessage('');
        // Close admin panel
        bottomSheetRef.current?.close();
      }
    } catch (error) {
      console.error('Error adding message:', error);
      Alert.alert('Error', 'Failed to add message');
    }
  };

  const handleUpdateMessage = async () => {
    if (!editingMessage) return;
    
    try {
      const response = await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/messages/${editingMessage.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: newUsername,
          text: newMessage,
        }),
      });
      
      if (response.ok) {
        setEditingMessage(null);
        setNewUsername('');
        setNewMessage('');
        // Close admin panel
        bottomSheetRef.current?.close();
      }
    } catch (error) {
      console.error('Error updating message:', error);
      Alert.alert('Error', 'Failed to update message');
    }
  };

  const handleDeleteMessage = async (id: string) => {
    try {
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/messages/${id}`, {
        method: 'DELETE',
      });
    } catch (error) {
      console.error('Error deleting message:', error);
      Alert.alert('Error', 'Failed to delete message');
    }
  };

  const handleUpdateViewerCount = async () => {
    const count = parseInt(viewerCountInput);
    if (isNaN(count)) {
      Alert.alert('Error', 'Please enter a valid number');
      return;
    }
    
    try {
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewer_count: count }),
      });
      // Close admin panel
      bottomSheetRef.current?.close();
    } catch (error) {
      console.error('Error updating viewer count:', error);
      Alert.alert('Error', 'Failed to update viewer count');
    }
  };

  const handleUpdateMessageSpeed = async (speed: number) => {
    try {
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_speed: speed }),
      });
    } catch (error) {
      console.error('Error updating message speed:', error);
    }
  };

  const handleToggleLoop = async () => {
    try {
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ loop_enabled: !settings.loop_enabled }),
      });
    } catch (error) {
      console.error('Error toggling loop:', error);
    }
  };

  const startEditMessage = (message: ChatMessage) => {
    setEditingMessage(message);
    setNewUsername(message.username);
    setNewMessage(message.text);
  };

  const toggleCameraFacing = () => {
    setFacing(current => (current === 'back' ? 'front' : 'back'));
  };

  if (!permission) {
    return <View style={styles.container} />;
  }

  if (!permission.granted) {
    return (
      <View style={styles.permissionContainer}>
        <Text style={styles.permissionText}>Camera access is required for live streaming</Text>
        <TouchableOpacity style={styles.permissionButton} onPress={requestPermission}>
          <Text style={styles.buttonText}>Grant Permission</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={styles.container}>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        {/* Video Container with Camera */}
        <View style={styles.videoContainer}>
          {/* Camera View */}
          <CameraView style={styles.camera} facing={facing}>
            {/* Camera flip button */}
            <TouchableOpacity style={styles.flipButton} onPress={toggleCameraFacing}>
              <Ionicons name="camera-reverse" size={28} color="#fff" />
            </TouchableOpacity>
          </CameraView>
          
          {/* Top Bar */}
          <View style={styles.topBar}>
            <View style={styles.liveIndicator}>
              <View style={styles.liveDot} />
              <Text style={styles.liveText}>LIVE</Text>
            </View>
            
            <View style={styles.viewerBadge}>
              <Ionicons name="eye" size={16} color="#fff" />
              <Text style={styles.viewerCount}>{settings.viewer_count.toLocaleString()}</Text>
            </View>
            
            <TouchableOpacity style={styles.closeButton}>
              <Ionicons name="close" size={28} color="#fff" />
            </TouchableOpacity>
          </View>
          
          {/* Chat Messages */}
          <View style={styles.chatContainer}>
            {displayedMessages.map((msg, index) => (
              <Animated.View
                key={`${msg.id}-${index}`}
                style={[
                  styles.chatMessage,
                  {
                    opacity: 1 - (displayedMessages.length - index - 1) * 0.15,
                  },
                ]}
              >
                <Text style={styles.username}>{msg.username}</Text>
                <Text style={styles.messageText}>{msg.text}</Text>
              </Animated.View>
            ))}
          </View>
          
          {/* Bottom Controls */}
          <View style={styles.bottomControls}>
            <TouchableOpacity style={styles.heartButton} onPress={createHeart}>
              <Ionicons name="heart" size={32} color="#fff" />
            </TouchableOpacity>
            
            <TouchableOpacity 
              style={styles.adminButton}
              onPress={() => bottomSheetRef.current?.expand()}
            >
              <Ionicons name="settings" size={24} color="#fff" />
              <Text style={styles.adminButtonText}>Admin</Text>
            </TouchableOpacity>
          </View>
          
          {/* Floating Hearts */}
          {hearts.map(heart => (
            <Animated.View
              key={heart.id}
              style={[
                styles.floatingHeart,
                {
                  opacity: heart.animation.interpolate({
                    inputRange: [0, 0.5, 1],
                    outputRange: [1, 1, 0],
                  }),
                  transform: [
                    {
                      translateY: heart.animation.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0, -height * 0.6],
                      }),
                    },
                    {
                      translateX: heart.animation.interpolate({
                        inputRange: [0, 0.5, 1],
                        outputRange: [0, 30, -20],
                      }),
                    },
                    {
                      scale: heart.animation.interpolate({
                        inputRange: [0, 0.5, 1],
                        outputRange: [1, 1.2, 0.8],
                      }),
                    },
                  ],
                },
              ]}
            >
              <Ionicons name="heart" size={50} color="#ff3b5c" />
            </Animated.View>
          ))}
        </View>
        
        {/* Admin Bottom Sheet */}
        <BottomSheet
          ref={bottomSheetRef}
          index={-1}
          snapPoints={['85%']}
          enablePanDownToClose
          backgroundStyle={styles.bottomSheetBackground}
          handleIndicatorStyle={styles.bottomSheetIndicator}
        >
          <BottomSheetScrollView style={styles.adminPanel}>
            <Text style={styles.adminTitle}>Admin Controls</Text>
            
            {/* Viewer Count */}
            <View style={styles.adminSection}>
              <Text style={styles.sectionTitle}>Viewer Count</Text>
              <View style={styles.inputRow}>
                <TextInput
                  style={styles.input}
                  value={viewerCountInput}
                  onChangeText={setViewerCountInput}
                  placeholder="Enter viewer count"
                  placeholderTextColor="#666"
                  keyboardType="numeric"
                />
                <TouchableOpacity style={styles.updateButton} onPress={handleUpdateViewerCount}>
                  <Text style={styles.buttonText}>Update</Text>
                </TouchableOpacity>
              </View>
            </View>
            
            {/* Message Speed */}
            <View style={styles.adminSection}>
              <Text style={styles.sectionTitle}>Message Speed: {settings.message_speed}s</Text>
              <View style={styles.speedButtons}>
                {[1, 2, 3, 4, 5].map(speed => (
                  <TouchableOpacity
                    key={speed}
                    style={[
                      styles.speedButton,
                      settings.message_speed === speed && styles.speedButtonActive,
                    ]}
                    onPress={() => handleUpdateMessageSpeed(speed)}
                  >
                    <Text
                      style={[
                        styles.speedButtonText,
                        settings.message_speed === speed && styles.speedButtonTextActive,
                      ]}
                    >
                      {speed}s
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
            
            {/* Loop Toggle */}
            <View style={styles.adminSection}>
              <TouchableOpacity style={styles.toggleRow} onPress={handleToggleLoop}>
                <Text style={styles.sectionTitle}>Loop Messages</Text>
                <View style={[styles.toggle, settings.loop_enabled && styles.toggleActive]}>
                  <View style={[styles.toggleThumb, settings.loop_enabled && styles.toggleThumbActive]} />
                </View>
              </TouchableOpacity>
            </View>
            
            {/* Add/Edit Message */}
            <View style={styles.adminSection}>
              <Text style={styles.sectionTitle}>
                {editingMessage ? 'Edit Message' : 'Add New Message'}
              </Text>
              <TextInput
                style={styles.input}
                value={newUsername}
                onChangeText={setNewUsername}
                placeholder="Username"
                placeholderTextColor="#666"
              />
              <TextInput
                style={styles.input}
                value={newMessage}
                onChangeText={setNewMessage}
                placeholder="Message text"
                placeholderTextColor="#666"
                multiline
              />
              <View style={styles.buttonRow}>
                {editingMessage ? (
                  <>
                    <TouchableOpacity
                      style={[styles.actionButton, styles.updateButtonFull]}
                      onPress={handleUpdateMessage}
                    >
                      <Text style={styles.buttonText}>Update</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.actionButton, styles.cancelButton]}
                      onPress={() => {
                        setEditingMessage(null);
                        setNewUsername('');
                        setNewMessage('');
                      }}
                    >
                      <Text style={styles.buttonText}>Cancel</Text>
                    </TouchableOpacity>
                  </>
                ) : (
                  <TouchableOpacity
                    style={[styles.actionButton, styles.addButton]}
                    onPress={handleAddMessage}
                  >
                    <Text style={styles.buttonText}>Add Message</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
            
            {/* Message List */}
            <View style={styles.adminSection}>
              <Text style={styles.sectionTitle}>Messages ({messages.length})</Text>
              {messages.map(msg => (
                <View key={msg.id} style={styles.messageItem}>
                  <View style={styles.messageItemContent}>
                    <Text style={styles.messageItemUsername}>{msg.username}</Text>
                    <Text style={styles.messageItemText}>{msg.text}</Text>
                  </View>
                  <View style={styles.messageItemActions}>
                    <TouchableOpacity
                      style={styles.iconButton}
                      onPress={() => startEditMessage(msg)}
                    >
                      <Ionicons name="pencil" size={20} color="#3b82f6" />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.iconButton}
                      onPress={() => handleDeleteMessage(msg.id)}
                    >
                      <Ionicons name="trash" size={20} color="#ef4444" />
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </View>
          </BottomSheetScrollView>
        </BottomSheet>
      </SafeAreaView>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000',
  },
  permissionContainer: {
    flex: 1,
    backgroundColor: '#000',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  permissionText: {
    color: '#fff',
    fontSize: 16,
    textAlign: 'center',
    marginBottom: 20,
  },
  permissionButton: {
    backgroundColor: '#3b82f6',
    paddingHorizontal: 30,
    paddingVertical: 14,
    borderRadius: 8,
  },
  safeArea: {
    flex: 1,
  },
  videoContainer: {
    flex: 1,
    position: 'relative',
  },
  camera: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  flipButton: {
    position: 'absolute',
    bottom: 20,
    left: 20,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    padding: 12,
    borderRadius: 25,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
    gap: 12,
  },
  liveIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 59, 92, 0.9)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 4,
    gap: 6,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#fff',
  },
  liveText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  viewerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 4,
    gap: 6,
  },
  viewerCount: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '600',
  },
  closeButton: {
    marginLeft: 'auto',
    padding: 4,
  },
  chatContainer: {
    position: 'absolute',
    bottom: 100,
    left: 16,
    right: 80,
    gap: 8,
  },
  chatMessage: {
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
    maxWidth: '85%',
  },
  username: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
  },
  messageText: {
    color: '#fff',
    fontSize: 14,
    lineHeight: 18,
  },
  bottomControls: {
    position: 'absolute',
    bottom: 20,
    right: 16,
    gap: 16,
    alignItems: 'center',
  },
  heartButton: {
    padding: 8,
  },
  adminButton: {
    backgroundColor: 'rgba(59, 130, 246, 0.9)',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
    alignItems: 'center',
    gap: 4,
  },
  adminButtonText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
  },
  floatingHeart: {
    position: 'absolute',
    bottom: 100,
    right: 30,
  },
  bottomSheetBackground: {
    backgroundColor: '#1a1a1a',
  },
  bottomSheetIndicator: {
    backgroundColor: '#666',
  },
  adminPanel: {
    flex: 1,
    paddingHorizontal: 20,
  },
  adminTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#fff',
    marginBottom: 24,
  },
  adminSection: {
    marginBottom: 28,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    color: '#fff',
    marginBottom: 12,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 12,
  },
  input: {
    flex: 1,
    backgroundColor: '#2a2a2a',
    color: '#fff',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 8,
    fontSize: 15,
    marginBottom: 12,
  },
  updateButton: {
    backgroundColor: '#3b82f6',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 8,
    justifyContent: 'center',
    marginBottom: 12,
  },
  buttonText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '600',
  },
  speedButtons: {
    flexDirection: 'row',
    gap: 10,
  },
  speedButton: {
    flex: 1,
    backgroundColor: '#2a2a2a',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  speedButtonActive: {
    backgroundColor: '#3b82f6',
  },
  speedButtonText: {
    color: '#999',
    fontSize: 14,
    fontWeight: '600',
  },
  speedButtonTextActive: {
    color: '#fff',
  },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  toggle: {
    width: 50,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#2a2a2a',
    padding: 2,
    justifyContent: 'center',
  },
  toggleActive: {
    backgroundColor: '#3b82f6',
  },
  toggleThumb: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#fff',
  },
  toggleThumbActive: {
    marginLeft: 'auto',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 12,
  },
  actionButton: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 8,
    alignItems: 'center',
  },
  addButton: {
    backgroundColor: '#10b981',
  },
  updateButtonFull: {
    backgroundColor: '#3b82f6',
  },
  cancelButton: {
    backgroundColor: '#6b7280',
  },
  messageItem: {
    backgroundColor: '#2a2a2a',
    padding: 12,
    borderRadius: 8,
    marginBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  messageItemContent: {
    flex: 1,
  },
  messageItemUsername: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 4,
  },
  messageItemText: {
    color: '#ddd',
    fontSize: 13,
  },
  messageItemActions: {
    flexDirection: 'row',
    gap: 12,
  },
  iconButton: {
    padding: 4,
  },
});