import React, { useEffect, useState, useRef } from 'react';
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
  Alert,
  FlatList,
  Image,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { GestureHandlerRootView, TapGestureHandler, State } from 'react-native-gesture-handler';
import { io, Socket } from 'socket.io-client';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';

const { height, width } = Dimensions.get('window');
const EXPO_PUBLIC_BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL;

interface ChatMessage {
  id: string;
  username: string;
  text: string;
  profile_pic?: string;
  order: number;
  timestamp: string;
}

interface JoinRequest {
  id: string;
  username: string;
  profile_pic?: string;
  timestamp: string;
  status: 'pending' | 'approved' | 'denied';
}

interface StreamerInfo {
  id: string;
  name: string;
  profile_pic?: string;
  timestamp: string;
}

interface AppSettings {
  id: string;
  viewer_count: number;
  message_speed: number;
  loop_enabled: boolean;
  max_join_requests: number;
  timestamp: string;
}

interface FloatingEmoji {
  id: string;
  emoji: string;
  animation: Animated.Value;
  translateX: number;
}

const EMOJIS = ['❤️', '😍', '🔥', '👏', '💯', '✨', '🎉', '😂', '🥰', '💖'];

export default function InstagramLive() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [displayedMessages, setDisplayedMessages] = useState<ChatMessage[]>([]);
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [streamerInfo, setStreamerInfo] = useState<StreamerInfo>({
    id: 'streamer_info',
    name: 'Live Stream',
    profile_pic: undefined,
    timestamp: new Date().toISOString(),
  });
  const [settings, setSettings] = useState<AppSettings>({
    id: 'app_settings',
    viewer_count: 0,
    message_speed: 3.0,
    loop_enabled: true,
    max_join_requests: 10,
    timestamp: new Date().toISOString(),
  });
  const [floatingEmojis, setFloatingEmojis] = useState<FloatingEmoji[]>([]);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [facing, setFacing] = useState<'front' | 'back'>('front');
  const [isLive, setIsLive] = useState(false);
  const [showPreLiveSetup, setShowPreLiveSetup] = useState(true);
  const [showMenu, setShowMenu] = useState(false);
  const [showJoinRequestModal, setShowJoinRequestModal] = useState(false);
  
  // Admin panel states
  const [currentAdminTab, setCurrentAdminTab] = useState<'controls' | 'messages' | 'requests' | 'streamer'>('controls');
  const [newUsername, setNewUsername] = useState('');
  const [newMessage, setNewMessage] = useState('');
  const [newProfilePic, setNewProfilePic] = useState<string | undefined>();
  const [editingMessage, setEditingMessage] = useState<ChatMessage | null>(null);
  const [viewerCountInput, setViewerCountInput] = useState('100');
  const [baseViewerCount, setBaseViewerCount] = useState(100); // Base count for fluctuation
  const [displayedViewerCount, setDisplayedViewerCount] = useState(100); // Fluctuating display count
  const [maxRequestsInput, setMaxRequestsInput] = useState('10');
  const [streamerName, setStreamerName] = useState('');
  const [streamerPic, setStreamerPic] = useState<string | undefined>();
  
  // Join request form
  const [requestUsername, setRequestUsername] = useState('');
  const [requestProfilePic, setRequestProfilePic] = useState<string | undefined>();
  
  const bottomSheetRef = useRef<BottomSheet>(null);
  const chatScrollRef = useRef<FlatList>(null);
  const messageIndexRef = useRef(0);
  const messageIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const emojiIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const viewerCountIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const doubleTapRef = useRef(null);

  useEffect(() => {
    initializeApp();
    setupWebSocket();
    
    return () => {
      if (messageIntervalRef.current) clearInterval(messageIntervalRef.current);
      if (emojiIntervalRef.current) clearInterval(emojiIntervalRef.current);
      if (viewerCountIntervalRef.current) clearInterval(viewerCountIntervalRef.current);
      if (socket) socket.disconnect();
    };
  }, []);

  // Viewer count fluctuation - ±10% every 1 second when live
  useEffect(() => {
    if (!isLive || baseViewerCount === 0) {
      if (viewerCountIntervalRef.current) clearInterval(viewerCountIntervalRef.current);
      setDisplayedViewerCount(baseViewerCount);
      return;
    }

    // Initial display
    setDisplayedViewerCount(baseViewerCount);

    viewerCountIntervalRef.current = setInterval(() => {
      const fluctuation = baseViewerCount * 0.1; // 10% of base count
      const min = Math.max(0, Math.floor(baseViewerCount - fluctuation));
      const max = Math.ceil(baseViewerCount + fluctuation);
      const randomCount = Math.floor(Math.random() * (max - min + 1)) + min;
      setDisplayedViewerCount(randomCount);
    }, 1000); // Fluctuate every 1 second

    return () => {
      if (viewerCountIntervalRef.current) clearInterval(viewerCountIntervalRef.current);
    };
  }, [isLive, baseViewerCount]);

  // Fast emoji generation - 130ms interval
  useEffect(() => {
    if (!isLive) {
      if (emojiIntervalRef.current) clearInterval(emojiIntervalRef.current);
      setFloatingEmojis([]); // Clear emojis when not live
      return;
    }

    emojiIntervalRef.current = setInterval(() => {
      createFloatingEmoji();
    }, 130); // 130ms = ~7-8 emojis per second

    return () => {
      if (emojiIntervalRef.current) clearInterval(emojiIntervalRef.current);
    };
  }, [isLive]);

  const setupWebSocket = () => {
    const newSocket = io(EXPO_PUBLIC_BACKEND_URL || '', {
      transports: ['websocket'],
      path: '/socket.io',
    });

    newSocket.on('connect', () => console.log('WebSocket connected'));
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
      // Update base viewer count when settings are updated via WebSocket
      setBaseViewerCount(updatedSettings.viewer_count);
      setViewerCountInput(updatedSettings.viewer_count.toString());
    });
    newSocket.on('new_join_request', (request: JoinRequest) => {
      setJoinRequests(prev => {
        const newRequests = [...prev, request];
        if (newRequests.length > settings.max_join_requests) {
          return newRequests.slice(-settings.max_join_requests);
        }
        return newRequests;
      });
    });
    newSocket.on('join_request_updated', (request: JoinRequest) => {
      setJoinRequests(prev => prev.map(r => r.id === request.id ? request : r));
    });
    newSocket.on('streamer_updated', (updatedStreamer: StreamerInfo) => {
      setStreamerInfo(updatedStreamer);
    });
    newSocket.on('disconnect', () => console.log('WebSocket disconnected'));

    setSocket(newSocket);
  };

  const initializeApp = async () => {
    try {
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/initialize`, { method: 'POST' });
      
      const [messagesRes, settingsRes, joinReqRes, streamerRes] = await Promise.all([
        fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/messages`),
        fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/settings`),
        fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/join-requests`),
        fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/streamer`),
      ]);
      
      const messagesData = await messagesRes.json();
      const settingsData = await settingsRes.json();
      const joinReqData = await joinReqRes.json();
      const streamerData = await streamerRes.json();
      
      setMessages(messagesData);
      setSettings(settingsData);
      setViewerCountInput(settingsData.viewer_count.toString());
      setBaseViewerCount(settingsData.viewer_count);
      setDisplayedViewerCount(settingsData.viewer_count);
      setMaxRequestsInput((settingsData.max_join_requests || 10).toString());
      const pendingRequests = joinReqData.filter((r: JoinRequest) => r.status === 'pending');
      setJoinRequests(pendingRequests.slice(0, settingsData.max_join_requests || 10));
      setStreamerInfo(streamerData);
      setStreamerName(streamerData.name);
      setStreamerPic(streamerData.profile_pic);
    } catch (error) {
      console.error('Error initializing app:', error);
    }
  };

  // Fixed message loop - use requestAnimationFrame for smooth performance
  useEffect(() => {
    if (messages.length === 0 || !settings.loop_enabled || !isLive) return;

    if (messageIntervalRef.current) clearInterval(messageIntervalRef.current);

    // Use setInterval with proper cleanup for better performance
    messageIntervalRef.current = setInterval(() => {
      if (messages.length > 0) {
        const nextMessage = messages[messageIndexRef.current % messages.length];
        setDisplayedMessages(prev => {
          const newMessages = [...prev, nextMessage];
          // Use requestAnimationFrame for smooth scrolling
          requestAnimationFrame(() => {
            chatScrollRef.current?.scrollToEnd({ animated: true });
          });
          return newMessages;
        });
        messageIndexRef.current += 1;
      }
    }, settings.message_speed * 1000);

    return () => {
      if (messageIntervalRef.current) clearInterval(messageIntervalRef.current);
    };
  }, [messages, settings.loop_enabled, settings.message_speed, isLive]);

  const createFloatingEmoji = () => {
    const id = Date.now().toString() + Math.random();
    const emoji = EMOJIS[Math.floor(Math.random() * EMOJIS.length)];
    const animation = new Animated.Value(0);
    const translateX = (Math.random() - 0.5) * 50;
    
    setFloatingEmojis(prev => {
      // Limit max emojis on screen for performance
      const limited = prev.length > 15 ? prev.slice(-15) : prev;
      return [...limited, { id, emoji, animation, translateX }];
    });
    
    Animated.timing(animation, {
      toValue: 1,
      duration: 1000, // Faster animation
      useNativeDriver: true,
    }).start(() => {
      setFloatingEmojis(prev => prev.filter(e => e.id !== id));
    });
  };

  const pickImage = async (type: 'message' | 'streamer' | 'request') => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.5,
      base64: true,
    });

    if (!result.canceled && result.assets[0].base64) {
      const base64Image = `data:image/jpeg;base64,${result.assets[0].base64}`;
      if (type === 'message') {
        setNewProfilePic(base64Image);
      } else if (type === 'streamer') {
        setStreamerPic(base64Image);
      } else {
        setRequestProfilePic(base64Image);
      }
    }
  };

  const handleDoubleTap = (event: any) => {
    if (event.nativeEvent.state === State.ACTIVE) {
      setFacing(current => (current === 'back' ? 'front' : 'back'));
    }
  };

  const handleCreateJoinRequest = async () => {
    if (!requestUsername) {
      Alert.alert('Error', 'Please enter a username');
      return;
    }
    
    if (joinRequests.length >= settings.max_join_requests) {
      Alert.alert('Request Limit Reached', `Maximum ${settings.max_join_requests} join requests allowed`);
      return;
    }
    
    try {
      const response = await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/join-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: requestUsername,
          profile_pic: requestProfilePic,
        }),
      });
      
      if (response.ok) {
        setRequestUsername('');
        setRequestProfilePic(undefined);
        setShowJoinRequestModal(false);
        Alert.alert('Success', 'Join request sent!');
      }
    } catch (error) {
      console.error('Error creating join request:', error);
      Alert.alert('Error', 'Failed to send join request');
    }
  };

  const handleAddMessage = async () => {
    if (!newUsername || !newMessage) {
      Alert.alert('Error', 'Please fill in username and message');
      return;
    }
    
    try {
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: newUsername,
          text: newMessage,
          profile_pic: newProfilePic,
          order: messages.length,
        }),
      });
      
      setNewUsername('');
      setNewMessage('');
      setNewProfilePic(undefined);
      if (isLive) bottomSheetRef.current?.close();
    } catch (error) {
      console.error('Error adding message:', error);
    }
  };

  const handleUpdateMessage = async () => {
    if (!editingMessage) return;
    
    try {
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/messages/${editingMessage.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: newUsername,
          text: newMessage,
          profile_pic: newProfilePic,
        }),
      });
      
      setEditingMessage(null);
      setNewUsername('');
      setNewMessage('');
      setNewProfilePic(undefined);
      if (isLive) bottomSheetRef.current?.close();
    } catch (error) {
      console.error('Error updating message:', error);
    }
  };

  const handleDeleteMessage = async (id: string) => {
    try {
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/messages/${id}`, { method: 'DELETE' });
    } catch (error) {
      console.error('Error deleting message:', error);
    }
  };

  const handleUpdateViewerCount = async () => {
    const count = parseInt(viewerCountInput);
    if (isNaN(count) || count < 0) {
      Alert.alert('Error', 'Please enter a valid positive number');
      return;
    }
    
    // Update base viewer count for fluctuation
    setBaseViewerCount(count);
    setDisplayedViewerCount(count);
    
    try {
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewer_count: count }),
      });
      if (isLive) bottomSheetRef.current?.close();
    } catch (error) {
      console.error('Error updating viewer count:', error);
    }
  };

  const handleUpdateMaxRequests = async () => {
    const maxRequests = parseInt(maxRequestsInput);
    if (isNaN(maxRequests) || maxRequests < 1) {
      Alert.alert('Error', 'Please enter a valid number (minimum 1)');
      return;
    }
    
    try {
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ max_join_requests: maxRequests }),
      });
      if (joinRequests.length > maxRequests) {
        setJoinRequests(prev => prev.slice(0, maxRequests));
      }
      Alert.alert('Success', 'Maximum join requests updated');
    } catch (error) {
      console.error('Error updating max requests:', error);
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

  const handleUpdateStreamer = async () => {
    if (!streamerName) {
      Alert.alert('Error', 'Please enter streamer name');
      return;
    }
    
    try {
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/streamer`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: streamerName,
          profile_pic: streamerPic,
        }),
      });
      bottomSheetRef.current?.close();
    } catch (error) {
      console.error('Error updating streamer:', error);
    }
  };

  const handleApproveJoinRequest = async (id: string) => {
    try {
      await fetch(`${EXPO_PUBLIC_BACKEND_URL}/api/join-requests/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'approved' }),
      });
      setJoinRequests(prev => prev.filter(r => r.id !== id));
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
    setNewProfilePic(message.profile_pic);
    setCurrentAdminTab('messages');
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
            setFloatingEmojis([]);
          },
        },
      ]
    );
  };

  const openAdminPanel = (tab: 'controls' | 'messages' | 'requests' | 'streamer') => {
    setCurrentAdminTab(tab);
    setShowMenu(false);
    bottomSheetRef.current?.expand();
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
            <TapGestureHandler
              ref={doubleTapRef}
              onHandlerStateChange={handleDoubleTap}
              numberOfTaps={2}
            >
              <View style={styles.cameraPreview}>
                <CameraView style={styles.camera} facing={facing} />
              </View>
            </TapGestureHandler>

            <View style={styles.setupPanel}>
              <Text style={styles.setupTitle}>Go Live Setup</Text>
              
              <TouchableOpacity 
                style={styles.setupRow}
                onPress={() => openAdminPanel('streamer')}
              >
                <View style={styles.setupLeft}>
                  {streamerInfo.profile_pic ? (
                    <Image source={{ uri: streamerInfo.profile_pic }} style={styles.setupAvatar} />
                  ) : (
                    <View style={styles.setupAvatarPlaceholder}>
                      <Ionicons name="person" size={24} color="#666" />
                    </View>
                  )}
                  <View>
                    <Text style={styles.setupLabel}>Streamer Info</Text>
                    <Text style={styles.setupValue}>{streamerInfo.name}</Text>
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={20} color="#666" />
              </TouchableOpacity>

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
                <Text style={styles.setupLabel}>Max Join Requests: {settings.max_join_requests}</Text>
                <Text style={styles.setupHint}>Control how many join requests you can manage</Text>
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
                <Text style={styles.setupHint}>Tap to manage messages before going live</Text>
                <TouchableOpacity 
                  style={styles.manageButton}
                  onPress={() => openAdminPanel('messages')}
                >
                  <Text style={styles.manageButtonText}>Manage Messages</Text>
                </TouchableOpacity>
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
          {/* Camera with Double-Tap */}
          <TapGestureHandler
            ref={doubleTapRef}
            onHandlerStateChange={handleDoubleTap}
            numberOfTaps={2}
          >
            <View style={styles.cameraWrapper}>
              <CameraView style={styles.camera} facing={facing} />
            </View>
          </TapGestureHandler>
          
          {/* Streamer Info (Top Left) - NO BACKGROUND */}
          <View style={styles.streamerInfo}>
            {streamerInfo.profile_pic ? (
              <Image source={{ uri: streamerInfo.profile_pic }} style={styles.streamerAvatar} />
            ) : (
              <View style={styles.streamerAvatarPlaceholder}>
                <Ionicons name="person" size={16} color="#fff" />
              </View>
            )}
            <Text style={styles.streamerName}>{streamerInfo.name}</Text>
          </View>

          {/* Top Bar (Right Side) */}
          <View style={styles.topBar}>
            <View style={styles.liveIndicator}>
              <View style={styles.liveDot} />
              <Text style={styles.liveText}>LIVE</Text>
            </View>
            
            <View style={styles.viewerBadge}>
              <Ionicons name="eye" size={14} color="#fff" />
              <Text style={styles.viewerCount}>{displayedViewerCount >= 1000 ? `${(displayedViewerCount / 1000).toFixed(1)}K` : displayedViewerCount}</Text>
            </View>
            
            <TouchableOpacity 
              style={styles.menuButton}
              onPress={() => setShowMenu(!showMenu)}
            >
              <Ionicons name="ellipsis-vertical" size={20} color="#fff" />
            </TouchableOpacity>
            
            <TouchableOpacity style={styles.closeButton} onPress={handleEndLive}>
              <Ionicons name="close" size={24} color="#fff" />
            </TouchableOpacity>
          </View>

          {/* 3-Dot Menu Dropdown */}
          {showMenu && (
            <View style={styles.menuDropdown}>
              <TouchableOpacity 
                style={styles.menuItem}
                onPress={() => openAdminPanel('controls')}
              >
                <Ionicons name="settings-outline" size={20} color="#fff" />
                <Text style={styles.menuItemText}>Admin Controls</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={styles.menuItem}
                onPress={() => openAdminPanel('messages')}
              >
                <Ionicons name="chatbubbles-outline" size={20} color="#fff" />
                <Text style={styles.menuItemText}>Manage Messages</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={styles.menuItem}
                onPress={() => openAdminPanel('requests')}
              >
                <Ionicons name="person-add-outline" size={20} color="#fff" />
                <Text style={styles.menuItemText}>Join Requests ({joinRequests.length}/{settings.max_join_requests})</Text>
              </TouchableOpacity>
              <TouchableOpacity 
                style={styles.menuItem}
                onPress={() => openAdminPanel('streamer')}
              >
                <Ionicons name="person-circle-outline" size={20} color="#fff" />
                <Text style={styles.menuItemText}>Streamer Settings</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Join Requests Notification */}
          {joinRequests.length > 0 && (
            <TouchableOpacity
              style={styles.joinRequestBadge}
              onPress={() => openAdminPanel('requests')}
            >
              <Ionicons name="person-add" size={18} color="#fff" />
              <Text style={styles.joinRequestCount}>{joinRequests.length}/{settings.max_join_requests}</Text>
              <Text style={styles.joinRequestText}>Join Request{joinRequests.length > 1 ? 's' : ''}</Text>
            </TouchableOpacity>
          )}
          
          {/* Scrollable Chat - NO BACKGROUND */}
          <View style={styles.chatContainer}>
            <FlatList
              ref={chatScrollRef}
              data={displayedMessages}
              keyExtractor={(item, index) => `${item.id}-${index}`}
              renderItem={({ item }) => (
                <View style={styles.chatMessage}>
                  {item.profile_pic ? (
                    <Image source={{ uri: item.profile_pic }} style={styles.chatAvatar} />
                  ) : (
                    <View style={styles.chatAvatarPlaceholder}>
                      <Ionicons name="person" size={12} color="#fff" />
                    </View>
                  )}
                  <View style={styles.chatContent}>
                    <Text style={styles.username}>{item.username}</Text>
                    <Text style={styles.messageText}>{item.text}</Text>
                  </View>
                </View>
              )}
              contentContainerStyle={styles.chatContentContainer}
              showsVerticalScrollIndicator={false}
            />
          </View>
          
          {/* Bottom Controls - Heart Only */}
          <View style={styles.bottomControls}>
            <TouchableOpacity style={styles.heartButton} onPress={createFloatingEmoji}>
              <Ionicons name="heart" size={32} color="#ff3b5c" />
            </TouchableOpacity>
          </View>
          
          {/* Super Fast Auto-Floating Emojis */}
          {floatingEmojis.map(item => (
            <Animated.Text
              key={item.id}
              style={[
                styles.floatingEmoji,
                {
                  opacity: item.animation.interpolate({
                    inputRange: [0, 0.2, 0.8, 1],
                    outputRange: [0, 1, 1, 0],
                  }),
                  transform: [
                    {
                      translateY: item.animation.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0, -height * 0.5],
                      }),
                    },
                    { translateX: item.translateX },
                    {
                      scale: item.animation.interpolate({
                        inputRange: [0, 0.1, 1],
                        outputRange: [0.3, 1, 0.7],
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
        
        {/* Join Request Modal */}
        <Modal
          visible={showJoinRequestModal}
          transparent
          animationType="slide"
          onRequestClose={() => setShowJoinRequestModal(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <Text style={styles.modalTitle}>Request to Join Live</Text>
              
              <TouchableOpacity 
                style={styles.pickerButton}
                onPress={() => pickImage('request')}
              >
                {requestProfilePic ? (
                  <Image source={{ uri: requestProfilePic }} style={styles.pickerImage} />
                ) : (
                  <View style={styles.pickerPlaceholder}>
                    <Ionicons name="camera" size={24} color="#666" />
                    <Text style={styles.pickerText}>Add Photo</Text>
                  </View>
                )}
              </TouchableOpacity>

              <TextInput
                style={styles.modalInput}
                value={requestUsername}
                onChangeText={setRequestUsername}
                placeholder="Enter your username"
                placeholderTextColor="#666"
              />

              <Text style={styles.modalHint}>
                {joinRequests.length}/{settings.max_join_requests} requests • {settings.max_join_requests - joinRequests.length} slots available
              </Text>

              <View style={styles.modalButtons}>
                <TouchableOpacity
                  style={[styles.modalButton, styles.modalCancelButton]}
                  onPress={() => {
                    setShowJoinRequestModal(false);
                    setRequestUsername('');
                    setRequestProfilePic(undefined);
                  }}
                >
                  <Text style={styles.buttonText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalButton, styles.modalSendButton]}
                  onPress={handleCreateJoinRequest}
                >
                  <Text style={styles.buttonText}>Send Request</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        {/* Admin Bottom Sheet */}
        <BottomSheet
          ref={bottomSheetRef}
          index={-1}
          snapPoints={['85%']}
          enablePanDownToClose
          backgroundStyle={styles.bottomSheetBackground}
          handleIndicatorStyle={styles.bottomSheetIndicator}
          onClose={() => setShowMenu(false)}
        >
          <BottomSheetScrollView style={styles.adminPanel}>
            <View style={styles.tabContainer}>
              <TouchableOpacity
                style={[styles.tab, currentAdminTab === 'controls' && styles.tabActive]}
                onPress={() => setCurrentAdminTab('controls')}
              >
                <Text style={[styles.tabText, currentAdminTab === 'controls' && styles.tabTextActive]}>Controls</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tab, currentAdminTab === 'messages' && styles.tabActive]}
                onPress={() => setCurrentAdminTab('messages')}
              >
                <Text style={[styles.tabText, currentAdminTab === 'messages' && styles.tabTextActive]}>Messages</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tab, currentAdminTab === 'requests' && styles.tabActive]}
                onPress={() => setCurrentAdminTab('requests')}
              >
                <Text style={[styles.tabText, currentAdminTab === 'requests' && styles.tabTextActive]}>
                  Requests ({joinRequests.length})
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tab, currentAdminTab === 'streamer' && styles.tabActive]}
                onPress={() => setCurrentAdminTab('streamer')}
              >
                <Text style={[styles.tabText, currentAdminTab === 'streamer' && styles.tabTextActive]}>Streamer</Text>
              </TouchableOpacity>
            </View>

            {currentAdminTab === 'controls' && (
              <>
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
                  <Text style={styles.sectionTitle}>Maximum Join Requests</Text>
                  <Text style={styles.setupHint}>Limit: {settings.max_join_requests} requests | Current: {joinRequests.length}</Text>
                  <View style={styles.inputRow}>
                    <TextInput
                      style={styles.input}
                      value={maxRequestsInput}
                      onChangeText={setMaxRequestsInput}
                      placeholder="Max join requests"
                      placeholderTextColor="#666"
                      keyboardType="numeric"
                    />
                    <TouchableOpacity style={styles.updateButton} onPress={handleUpdateMaxRequests}>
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
              </>
            )}

            {currentAdminTab === 'messages' && (
              <>
                <View style={styles.adminSection}>
                  <Text style={styles.sectionTitle}>
                    {editingMessage ? 'Edit Message' : 'Add New Message'}
                  </Text>
                  
                  <TouchableOpacity 
                    style={styles.pickerButton}
                    onPress={() => pickImage('message')}
                  >
                    {newProfilePic ? (
                      <Image source={{ uri: newProfilePic }} style={styles.pickerImage} />
                    ) : (
                      <View style={styles.pickerPlaceholder}>
                        <Ionicons name="camera" size={24} color="#666" />
                        <Text style={styles.pickerText}>Add Profile Pic</Text>
                      </View>
                    )}
                  </TouchableOpacity>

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
                            setNewProfilePic(undefined);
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
                  <Text style={styles.sectionTitle}>All Messages ({messages.length})</Text>
                  {messages.map(msg => (
                    <View key={msg.id} style={styles.messageItem}>
                      {msg.profile_pic ? (
                        <Image source={{ uri: msg.profile_pic }} style={styles.messageItemAvatar} />
                      ) : (
                        <View style={styles.messageItemAvatarPlaceholder}>
                          <Ionicons name="person" size={16} color="#666" />
                        </View>
                      )}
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

            {currentAdminTab === 'requests' && (
              <View style={styles.adminSection}>
                <Text style={styles.sectionTitle}>Join Requests ({joinRequests.length}/{settings.max_join_requests})</Text>
                <Text style={styles.setupHint}>You can manage up to {settings.max_join_requests} join requests</Text>
                
                {/* Create Join Request Button */}
                <TouchableOpacity
                  style={styles.createRequestButton}
                  onPress={() => {
                    bottomSheetRef.current?.close();
                    setTimeout(() => setShowJoinRequestModal(true), 300);
                  }}
                >
                  <Ionicons name="person-add" size={20} color="#fff" />
                  <Text style={styles.buttonText}>Create Join Request</Text>
                </TouchableOpacity>
                
                {joinRequests.length === 0 ? (
                  <View style={styles.emptyState}>
                    <Ionicons name="checkmark-circle" size={48} color="#10b981" />
                    <Text style={styles.emptyText}>No pending requests</Text>
                  </View>
                ) : (
                  joinRequests.map(request => (
                    <View key={request.id} style={styles.joinRequestItem}>
                      <View style={styles.joinRequestInfo}>
                        {request.profile_pic ? (
                          <Image source={{ uri: request.profile_pic }} style={styles.requestAvatar} />
                        ) : (
                          <View style={styles.requestAvatarPlaceholder}>
                            <Ionicons name="person" size={24} color="#666" />
                          </View>
                        )}
                        <View style={styles.joinRequestDetails}>
                          <Text style={styles.joinRequestUsername}>{request.username}</Text>
                          <Text style={styles.joinRequestTime}>
                            {new Date(request.timestamp).toLocaleTimeString()}
                          </Text>
                        </View>
                      </View>
                      <View style={styles.joinRequestActions}>
                        <TouchableOpacity
                          style={[styles.joinRequestButtonAction, styles.approveButton]}
                          onPress={() => handleApproveJoinRequest(request.id)}
                        >
                          <Text style={styles.buttonText}>Approve</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.joinRequestButtonAction, styles.denyButton]}
                          onPress={() => handleDenyJoinRequest(request.id)}
                        >
                          <Text style={styles.buttonText}>Deny</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))
                )}
              </View>
            )}

            {currentAdminTab === 'streamer' && (
              <View style={styles.adminSection}>
                <Text style={styles.sectionTitle}>Streamer Settings</Text>
                
                <TouchableOpacity 
                  style={styles.pickerButton}
                  onPress={() => pickImage('streamer')}
                >
                  {streamerPic ? (
                    <Image source={{ uri: streamerPic }} style={styles.pickerImageLarge} />
                  ) : (
                    <View style={styles.pickerPlaceholderLarge}>
                      <Ionicons name="camera" size={32} color="#666" />
                      <Text style={styles.pickerText}>Add Streamer Photo</Text>
                    </View>
                  )}
                </TouchableOpacity>

                <Text style={styles.inputLabel}>Streamer Name</Text>
                <TextInput
                  style={styles.input}
                  value={streamerName}
                  onChangeText={setStreamerName}
                  placeholder="Enter streamer name"
                  placeholderTextColor="#666"
                />

                <TouchableOpacity
                  style={[styles.actionButton, styles.updateButtonFull]}
                  onPress={handleUpdateStreamer}
                >
                  <Text style={styles.buttonText}>Update Streamer Info</Text>
                </TouchableOpacity>
              </View>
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
  camera: {
    flex: 1,
  },
  cameraWrapper: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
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
  setupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#2a2a2a',
    padding: 16,
    borderRadius: 12,
    marginBottom: 16,
  },
  setupLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  setupAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  setupAvatarPlaceholder: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#3a3a3a',
    justifyContent: 'center',
    alignItems: 'center',
  },
  setupSection: {
    marginBottom: 20,
  },
  setupLabel: {
    fontSize: 16,
    fontWeight: '600',
    color: '#fff',
    marginBottom: 4,
  },
  setupValue: {
    fontSize: 14,
    color: '#999',
  },
  setupInput: {
    backgroundColor: '#2a2a2a',
    color: '#fff',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 8,
    fontSize: 15,
    marginTop: 8,
  },
  setupHint: {
    fontSize: 13,
    color: '#666',
    marginTop: 4,
    marginBottom: 8,
  },
  manageButton: {
    backgroundColor: '#3b82f6',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
  },
  manageButtonText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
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
  streamerInfo: {
    position: 'absolute',
    top: 16,
    left: 16,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 20,
    gap: 8,
  },
  streamerAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: '#ff3b5c',
  },
  streamerAvatarPlaceholder: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(58, 58, 58, 0.8)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: '#ff3b5c',
  },
  streamerName: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '700',
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  topBar: {
    position: 'absolute',
    top: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  liveIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 59, 92, 0.95)',
    paddingHorizontal: 10,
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
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  viewerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 4,
    gap: 4,
  },
  viewerCount: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
  },
  menuButton: {
    padding: 8,
  },
  closeButton: {
    padding: 6,
  },
  menuDropdown: {
    position: 'absolute',
    top: 60,
    right: 16,
    backgroundColor: 'rgba(26, 26, 26, 0.95)',
    borderRadius: 12,
    overflow: 'hidden',
    minWidth: 200,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.1)',
  },
  menuItemText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '500',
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
    fontSize: 11,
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
    right: 16,
    height: 220,
  },
  chatContentContainer: {
    paddingVertical: 8,
    gap: 8,
  },
  chatMessage: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 18,
    maxWidth: '85%',
    gap: 8,
  },
  chatAvatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  chatAvatarPlaceholder: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(58, 58, 58, 0.8)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  chatContent: {
    flex: 1,
  },
  username: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  messageText: {
    color: '#fff',
    fontSize: 13,
    lineHeight: 17,
    textShadowColor: 'rgba(0, 0, 0, 0.75)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  bottomControls: {
    position: 'absolute',
    bottom: 20,
    right: 16,
    gap: 12,
  },
  heartButton: {
    padding: 12,
  },
  joinRequestButton: {
    backgroundColor: 'rgba(59, 130, 246, 0.9)',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
    alignItems: 'center',
    gap: 4,
  },
  joinRequestButtonText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
  },
  floatingEmoji: {
    position: 'absolute',
    bottom: 100,
    right: 30,
    fontSize: 20,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  modalContent: {
    backgroundColor: '#1a1a1a',
    borderRadius: 20,
    padding: 24,
    width: '100%',
    maxWidth: 400,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#fff',
    marginBottom: 20,
    textAlign: 'center',
  },
  modalInput: {
    backgroundColor: '#2a2a2a',
    color: '#fff',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 8,
    fontSize: 15,
    marginBottom: 12,
  },
  modalHint: {
    fontSize: 13,
    color: '#666',
    marginBottom: 20,
    textAlign: 'center',
  },
  modalButtons: {
    flexDirection: 'row',
    gap: 12,
  },
  modalButton: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 8,
    alignItems: 'center',
  },
  modalCancelButton: {
    backgroundColor: '#6b7280',
  },
  modalSendButton: {
    backgroundColor: '#3b82f6',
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
  tabContainer: {
    flexDirection: 'row',
    marginBottom: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#2a2a2a',
  },
  tab: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
  },
  tabActive: {
    borderBottomWidth: 2,
    borderBottomColor: '#3b82f6',
  },
  tabText: {
    color: '#666',
    fontSize: 14,
    fontWeight: '600',
  },
  tabTextActive: {
    color: '#3b82f6',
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
  inputLabel: {
    fontSize: 14,
    color: '#999',
    marginBottom: 8,
  },
  updateButton: {
    backgroundColor: '#3b82f6',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 8,
    justifyContent: 'center',
    marginBottom: 12,
  },
  createRequestButton: {
    backgroundColor: '#3b82f6',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 8,
    marginBottom: 16,
    gap: 8,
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
  pickerButton: {
    alignSelf: 'center',
    marginBottom: 16,
  },
  pickerImage: {
    width: 80,
    height: 80,
    borderRadius: 40,
  },
  pickerImageLarge: {
    width: 120,
    height: 120,
    borderRadius: 60,
  },
  pickerPlaceholder: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#2a2a2a',
    justifyContent: 'center',
    alignItems: 'center',
  },
  pickerPlaceholderLarge: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: '#2a2a2a',
    justifyContent: 'center',
    alignItems: 'center',
  },
  pickerText: {
    color: '#666',
    fontSize: 11,
    marginTop: 4,
    textAlign: 'center',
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
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#2a2a2a',
    padding: 12,
    borderRadius: 8,
    marginBottom: 10,
    gap: 10,
  },
  messageItemAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  messageItemAvatarPlaceholder: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#3a3a3a',
    justifyContent: 'center',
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
  requestAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  requestAvatarPlaceholder: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#3a3a3a',
    justifyContent: 'center',
    alignItems: 'center',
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
  joinRequestButtonAction: {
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
});
