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
  FlatList,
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

interface FloatingEmoji {
  id: string;
  emoji: string;
  animation: Animated.Value;
  translateX: number;
}

const EMOJIS = ['❤️', '😍', '🔥', '👏', '💯', '✨', '🎉'];

export default function InstagramLive() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [displayedMessages, setDisplayedMessages] = useState<ChatMessage[]>([]);
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [settings, setSettings] = useState<AppSettings>({
    id: 'app_settings',
    viewer_count: 0,
    message_speed: 3.0,
    loop_enabled: true,
    timestamp: new Date().toISOString(),
  });
  const [floatingEmojis, setFloatingEmojis] = useState<FloatingEmoji[]>([]);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [facing, setFacing] = useState<'front' | 'back'>('front');
  const [isLive, setIsLive] = useState(false);
  const [showPreLiveSetup, setShowPreLiveSetup] = useState(true);
  
  // Admin panel states
  const [newUsername, setNewUsername] = useState('');
  const [newMessage, setNewMessage] = useState('');
  const [editingMessage, setEditingMessage] = useState<ChatMessage | null>(null);
  const [viewerCountInput, setViewerCountInput] = useState('100');
  const [showJoinRequests, setShowJoinRequests] = useState(false);
  
  const bottomSheetRef = useRef<BottomSheet>(null);
  const chatScrollRef = useRef<FlatList>(null);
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
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/initialize`, {
        method: 'POST',
      });
      
      const messagesRes = await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/messages`);
      const messagesData = await messagesRes.json();
      setMessages(messagesData);
      
      const settingsRes = await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/settings`);
      const settingsData = await settingsRes.json();
      setSettings(settingsData);
      setViewerCountInput(settingsData.viewer_count.toString());

      const joinReqRes = await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/join-requests`);
      const joinReqData = await joinReqRes.json();
      setJoinRequests(joinReqData.filter((r: JoinRequest) => r.status === 'pending'));
    } catch (error) {
      console.error('Error initializing app:', error);
    }
  };

  // Message loop effect
  useEffect(() => {
    if (messages.length === 0 || !settings.loop_enabled || !isLive) return;

    if (messageIntervalRef.current) {
      clearInterval(messageIntervalRef.current);
    }

    messageIntervalRef.current = setInterval(() => {
      const nextMessage = messages[messageIndexRef.current % messages.length];
      setDisplayedMessages(prev => {
        const newMessages = [...prev, nextMessage];
        // Auto scroll to bottom
        setTimeout(() => {
          chatScrollRef.current?.scrollToEnd({ animated: true });
        }, 100);
        return newMessages;
      });
      messageIndexRef.current += 1;
    }, settings.message_speed * 1000);

    return () => {
      if (messageIntervalRef.current) {
        clearInterval(messageIntervalRef.current);
      }
    };
  }, [messages, settings.loop_enabled, settings.message_speed, isLive]);

  // Emoji animation
  const createFloatingEmoji = () => {
    const id = Date.now().toString() + Math.random();
    const emoji = EMOJIS[Math.floor(Math.random() * EMOJIS.length)];
    const animation = new Animated.Value(0);
    const translateX = (Math.random() - 0.5) * 40;
    
    setFloatingEmojis(prev => [...prev, { id, emoji, animation, translateX }]);
    
    Animated.timing(animation, {
      toValue: 1,
      duration: 2500,
      useNativeDriver: true,
    }).start(() => {
      setFloatingEmojis(prev => prev.filter(e => e.id !== id));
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
        if (isLive) bottomSheetRef.current?.close();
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
        if (isLive) bottomSheetRef.current?.close();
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
      if (isLive) bottomSheetRef.current?.close();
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

  const handleApproveJoinRequest = async (id: string) => {
    try {
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/join-requests/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'approved' }),
      });
    } catch (error) {
      console.error('Error approving request:', error);
    }
  };

  const handleDenyJoinRequest = async (id: string) => {
    try {
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/join-requests/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'denied' }),
      });
      setJoinRequests(prev => prev.filter(r => r.id !== id));
    } catch (error) {
      console.error('Error denying request:', error);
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

  const handleGoLive = () => {
    setShowPreLiveSetup(false);
    setIsLive(true);
  };

  const handleEndLive = () => {
    Alert.alert(
      'End Live Stream?',
      'Are you sure you want to end this live stream?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'End',
          style: 'destructive',
          onPress: () => {
            setIsLive(false);
            setShowPreLiveSetup(true);
            setDisplayedMessages([]);
            messageIndexRef.current = 0;
          },
        },
      ]
    );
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

  // Pre-Live Setup Screen
  if (showPreLiveSetup && !isLive) {
    return (
      <GestureHandlerRootView style={styles.container}>
        <StatusBar barStyle="light-content" />
        <SafeAreaView style={styles.safeArea} edges={['top']}>
          <View style={styles.setupContainer}>
            {/* Camera Preview */}
            <View style={styles.cameraPreview}>
              <CameraView style={styles.camera} facing={facing}>
                <TouchableOpacity style={styles.flipButton} onPress={toggleCameraFacing}>
                  <Ionicons name="camera-reverse" size={28} color="#fff" />
                </TouchableOpacity>
              </CameraView>
            </View>

            {/* Setup Panel */}
            <View style={styles.setupPanel}>
              <Text style={styles.setupTitle}>Go Live Setup</Text>
              
              <View style={styles.setupSection}>
                <Text style={styles.setupLabel}>Starting Viewer Count</Text>
                <TextInput
                  style={styles.setupInput}
                  value={viewerCountInput}
                  onChangeText={setViewerCountInput}
                  placeholder="Enter viewer count"
                  placeholderTextColor="#666"
                  keyboardType="numeric"
                />
              </View>

              <View style={styles.setupSection}>
                <Text style={styles.setupLabel}>Message Speed: {settings.message_speed}s</Text>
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

              <View style={styles.setupSection}>
                <TouchableOpacity style={styles.toggleRow} onPress={handleToggleLoop}>
                  <Text style={styles.setupLabel}>Loop Messages</Text>
                  <View style={[styles.toggle, settings.loop_enabled && styles.toggleActive]}>
                    <View style={[styles.toggleThumb, settings.loop_enabled && styles.toggleThumbActive]} />
                  </View>
                </TouchableOpacity>
              </View>

              <View style={styles.setupSection}>
                <Text style={styles.setupLabel}>Ready Messages: {messages.length}</Text>
                <Text style={styles.setupHint}>You can manage messages after going live</Text>
              </View>

              <TouchableOpacity style={styles.goLiveButton} onPress={handleGoLive}>
                <Ionicons name="videocam" size={24} color="#fff" style={{ marginRight: 8 }} />
                <Text style={styles.goLiveText}>GO LIVE</Text>
              </TouchableOpacity>
            </View>
          </View>
        </SafeAreaView>
      </GestureHandlerRootView>
    );
  }

  // Live Stream Screen
  return (
    <GestureHandlerRootView style={styles.container}>
      <StatusBar barStyle="light-content" />
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <View style={styles.videoContainer}>
          {/* Camera View */}
          <CameraView style={styles.camera} facing={facing}>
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
            
            <TouchableOpacity style={styles.closeButton} onPress={handleEndLive}>
              <Ionicons name="close" size={28} color="#fff" />
            </TouchableOpacity>
          </View>

          {/* Join Requests Notification */}
          {joinRequests.length > 0 && (
            <TouchableOpacity
              style={styles.joinRequestBadge}
              onPress={() => {
                setShowJoinRequests(true);
                bottomSheetRef.current?.expand();
              }}
            >
              <Ionicons name="person-add" size={18} color="#fff" />
              <Text style={styles.joinRequestCount}>{joinRequests.length}</Text>
              <Text style={styles.joinRequestText}>Join Request{joinRequests.length > 1 ? 's' : ''}</Text>
            </TouchableOpacity>
          )}
          
          {/* Scrollable Chat Messages */}
          <View style={styles.chatContainer}>
            <FlatList
              ref={chatScrollRef}
              data={displayedMessages}
              keyExtractor={(item, index) => `${item.id}-${index}`}
              renderItem={({ item }) => (
                <View style={styles.chatMessage}>
                  <Text style={styles.username}>{item.username}</Text>
                  <Text style={styles.messageText}>{item.text}</Text>
                </View>
              )}
              contentContainerStyle={styles.chatContent}
              showsVerticalScrollIndicator={false}
            />
          </View>
          
          {/* Bottom Controls */}
          <View style={styles.bottomControls}>
            <TouchableOpacity style={styles.emojiButton} onPress={createFloatingEmoji}>
              <Ionicons name="heart" size={32} color="#fff" />
            </TouchableOpacity>
            
            <TouchableOpacity 
              style={styles.adminButton}
              onPress={() => {
                setShowJoinRequests(false);
                bottomSheetRef.current?.expand();
              }}
            >
              <Ionicons name="settings" size={24} color="#fff" />
              <Text style={styles.adminButtonText}>Admin</Text>
            </TouchableOpacity>
          </View>
          
          {/* Floating Emojis */}
          {floatingEmojis.map(item => (
            <Animated.Text
              key={item.id}
              style={[
                styles.floatingEmoji,
                {
                  opacity: item.animation.interpolate({
                    inputRange: [0, 0.3, 0.7, 1],
                    outputRange: [0, 1, 1, 0],
                  }),
                  transform: [
                    {
                      translateY: item.animation.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0, -height * 0.4],
                      }),
                    },
                    {
                      translateX: item.translateX,
                    },
                    {
                      scale: item.animation.interpolate({
                        inputRange: [0, 0.2, 1],
                        outputRange: [0.5, 1, 0.8],
                      }),
                    },
                  ],
                },
              ]}
            >
              {item.emoji}
            </Animated.Text>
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
            {showJoinRequests ? (
              <>
                <View style={styles.adminHeader}>
                  <TouchableOpacity onPress={() => setShowJoinRequests(false)}>
                    <Ionicons name="arrow-back" size={24} color="#fff" />
                  </TouchableOpacity>
                  <Text style={styles.adminTitle}>Join Requests ({joinRequests.length})</Text>
                </View>

                {joinRequests.length === 0 ? (
                  <View style={styles.emptyState}>
                    <Ionicons name="checkmark-circle" size={48} color="#10b981" />
                    <Text style={styles.emptyText}>No pending requests</Text>
                  </View>
                ) : (
                  joinRequests.map(request => (
                    <View key={request.id} style={styles.joinRequestItem}>
                      <View style={styles.joinRequestInfo}>
                        <Ionicons name="person-circle" size={40} color="#666" />
                        <View style={styles.joinRequestDetails}>
                          <Text style={styles.joinRequestUsername}>{request.username}</Text>
                          <Text style={styles.joinRequestTime}>
                            {new Date(request.timestamp).toLocaleTimeString()}
                          </Text>
                        </View>
                      </View>
                      <View style={styles.joinRequestActions}>
                        <TouchableOpacity
                          style={[styles.joinRequestButton, styles.approveButton]}
                          onPress={() => handleApproveJoinRequest(request.id)}
                        >
                          <Text style={styles.buttonText}>Approve</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.joinRequestButton, styles.denyButton]}
                          onPress={() => handleDenyJoinRequest(request.id)}
                        >
                          <Text style={styles.buttonText}>Deny</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))
                )}
              </>
            ) : (
              <>
                <Text style={styles.adminTitle}>Admin Controls</Text>
                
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
                
                <View style={styles.adminSection}>
                  <TouchableOpacity style={styles.toggleRow} onPress={handleToggleLoop}>
                    <Text style={styles.sectionTitle}>Loop Messages</Text>
                    <View style={[styles.toggle, settings.loop_enabled && styles.toggleActive]}>
                      <View style={[styles.toggleThumb, settings.loop_enabled && styles.toggleThumbActive]} />
                    </View>
                  </TouchableOpacity>
                </View>
                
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
                    style={[styles.input, styles.multilineInput]}
                    value={newMessage}
                    onChangeText={setNewMessage}
                    placeholder="Message text"
                    placeholderTextColor="#666"
                    multiline
                    numberOfLines={3}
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
              </>
            )}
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
  setupContainer: {
    flex: 1,
  },
  cameraPreview: {
    flex: 1,
    position: 'relative',
  },
  setupPanel: {
    backgroundColor: '#1a1a1a',
    padding: 20,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  setupTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#fff',
    marginBottom: 20,
  },
  setupSection: {
    marginBottom: 20,
  },
  setupLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: '#fff',
    marginBottom: 8,
  },
  setupInput: {
    backgroundColor: '#2a2a2a',
    color: '#fff',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 8,
    fontSize: 15,
  },
  setupHint: {
    fontSize: 13,
    color: '#666',
    marginTop: 4,
  },
  goLiveButton: {
    backgroundColor: '#ff3b5c',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 16,
    borderRadius: 12,
    marginTop: 10,
  },
  goLiveText: {
    color: '#fff',
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: 1,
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
  joinRequestBadge: {
    position: 'absolute',
    top: 80,
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(59, 130, 246, 0.95)',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 8,
    gap: 10,
  },
  joinRequestCount: {
    backgroundColor: '#fff',
    color: '#3b82f6',
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  joinRequestText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
    flex: 1,
  },
  chatContainer: {
    position: 'absolute',
    bottom: 100,
    left: 16,
    right: 80,
    height: 200,
  },
  chatContent: {
    paddingVertical: 8,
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
  emojiButton: {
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
  floatingEmoji: {
    position: 'absolute',
    bottom: 100,
    right: 30,
    fontSize: 30,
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
  adminHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginBottom: 20,
  },
  adminTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: '#fff',
    marginBottom: 24,
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: 40,
  },
  emptyText: {
    color: '#666',
    fontSize: 16,
    marginTop: 12,
  },
  joinRequestItem: {
    backgroundColor: '#2a2a2a',
    padding: 16,
    borderRadius: 12,
    marginBottom: 12,
  },
  joinRequestInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
    gap: 12,
  },
  joinRequestDetails: {
    flex: 1,
  },
  joinRequestUsername: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 4,
  },
  joinRequestTime: {
    color: '#666',
    fontSize: 13,
  },
  joinRequestActions: {
    flexDirection: 'row',
    gap: 12,
  },
  joinRequestButton: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  approveButton: {
    backgroundColor: '#10b981',
  },
  denyButton: {
    backgroundColor: '#ef4444',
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
  multilineInput: {
    height: 80,
    textAlignVertical: 'top',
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
