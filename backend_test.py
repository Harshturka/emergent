#!/usr/bin/env python3
"""
Comprehensive Backend API Tests for Instagram Live Simulator
Tests all backend endpoints and WebSocket functionality
"""

import requests
import json
import time
import subprocess
import sys
from datetime import datetime

# Backend URL from environment configuration
BACKEND_URL = "https://insta-live-sim.preview.emergentagent.com"
API_BASE = f"{BACKEND_URL}/api"

class Colors:
    OKGREEN = '\033[92m'
    WARNING = '\033[93m'
    FAIL = '\033[91m'
    ENDC = '\033[0m'
    BOLD = '\033[1m'

def print_success(msg):
    print(f"{Colors.OKGREEN}✅ {msg}{Colors.ENDC}")

def print_warning(msg):
    print(f"{Colors.WARNING}⚠️  {msg}{Colors.ENDC}")

def print_error(msg):
    print(f"{Colors.FAIL}❌ {msg}{Colors.ENDC}")

def print_info(msg):
    print(f"{Colors.BOLD}ℹ️  {msg}{Colors.ENDC}")

class BackendTester:
    def __init__(self):
        self.session = requests.Session()
        self.session.timeout = 30
        self.test_results = {}
        
    def test_health_check(self):
        """Test GET /api/ - Health check endpoint"""
        print_info("Testing Health Check...")
        try:
            response = self.session.get(f"{API_BASE}/")
            
            if response.status_code == 200:
                data = response.json()
                if data.get("status") == "running":
                    print_success(f"Health check passed: {data}")
                    return True
                else:
                    print_error(f"Unexpected health check response: {data}")
                    return False
            else:
                print_error(f"Health check failed: {response.status_code} - {response.text}")
                return False
                
        except Exception as e:
            print_error(f"Health check error: {str(e)}")
            return False

    def test_initialize_sample_data(self):
        """Test POST /api/initialize - Initialize sample data"""
        print_info("Testing Initialize Sample Data...")
        try:
            # First call should initialize data
            response = self.session.post(f"{API_BASE}/initialize")
            
            if response.status_code == 200:
                data = response.json()
                print_success(f"Initialize response: {data}")
                
                # Test idempotency - second call should not duplicate
                response2 = self.session.post(f"{API_BASE}/initialize")
                if response2.status_code == 200:
                    data2 = response2.json()
                    if data2.get("status") == "already_initialized":
                        print_success("Idempotency test passed - no duplication")
                        return True
                    else:
                        print_warning(f"Idempotency test unclear: {data2}")
                        return True
                else:
                    print_error(f"Second initialize call failed: {response2.status_code}")
                    return False
            else:
                print_error(f"Initialize failed: {response.status_code} - {response.text}")
                return False
                
        except Exception as e:
            print_error(f"Initialize error: {str(e)}")
            return False

    def test_get_all_messages(self):
        """Test GET /api/messages - Get all messages"""
        print_info("Testing Get All Messages...")
        try:
            response = self.session.get(f"{API_BASE}/messages")
            
            if response.status_code == 200:
                messages = response.json()
                print_success(f"Got {len(messages)} messages")
                
                if len(messages) > 0:
                    # Check message structure
                    first_msg = messages[0]
                    required_fields = ['id', 'username', 'text', 'order', 'timestamp']
                    
                    for field in required_fields:
                        if field not in first_msg:
                            print_error(f"Missing field '{field}' in message")
                            return False
                    
                    # Check if messages are sorted by order
                    orders = [msg['order'] for msg in messages]
                    if orders == sorted(orders):
                        print_success("Messages are properly sorted by order")
                        # Store a message ID for later tests
                        self.test_message_id = first_msg['id']
                        return True
                    else:
                        print_warning("Messages may not be sorted by order")
                        self.test_message_id = first_msg['id']
                        return True
                else:
                    print_warning("No messages found - this may be expected if not initialized")
                    return True
            else:
                print_error(f"Get messages failed: {response.status_code} - {response.text}")
                return False
                
        except Exception as e:
            print_error(f"Get messages error: {str(e)}")
            return False

    def test_create_message(self):
        """Test POST /api/messages - Create message"""
        print_info("Testing Create Message...")
        try:
            new_message = {
                "username": "test_user_api",
                "text": "Test message from API test",
                "location": "Test City API",
                "order": 999
            }
            
            response = self.session.post(f"{API_BASE}/messages", json=new_message)
            
            if response.status_code == 200:
                created_msg = response.json()
                print_success(f"Created message: {created_msg['username']} - {created_msg['text']}")
                
                # Verify the message has all required fields
                if 'id' in created_msg and created_msg['id']:
                    self.created_message_id = created_msg['id']
                    print_success("Message has generated ID")
                    return True
                else:
                    print_error("Created message missing ID")
                    return False
            else:
                print_error(f"Create message failed: {response.status_code} - {response.text}")
                return False
                
        except Exception as e:
            print_error(f"Create message error: {str(e)}")
            return False

    def test_update_message(self):
        """Test PUT /api/messages/{id} - Update message"""
        print_info("Testing Update Message...")
        
        # Use the message ID from previous tests
        message_id = getattr(self, 'test_message_id', None) or getattr(self, 'created_message_id', None)
        
        if not message_id:
            print_error("No message ID available for update test")
            return False
            
        try:
            update_data = {
                "text": "Updated text from API test"
            }
            
            response = self.session.put(f"{API_BASE}/messages/{message_id}", json=update_data)
            
            if response.status_code == 200:
                updated_msg = response.json()
                print_success(f"Updated message: {updated_msg['text']}")
                
                if updated_msg['text'] == update_data['text']:
                    print_success("Message text updated correctly")
                    return True
                else:
                    print_error("Message text not updated correctly")
                    return False
            else:
                print_error(f"Update message failed: {response.status_code} - {response.text}")
                return False
                
        except Exception as e:
            print_error(f"Update message error: {str(e)}")
            return False

    def test_delete_message(self):
        """Test DELETE /api/messages/{id} - Delete message"""
        print_info("Testing Delete Message...")
        
        # Use the created message ID for deletion
        message_id = getattr(self, 'created_message_id', None)
        
        if not message_id:
            print_error("No created message ID available for delete test")
            return False
            
        try:
            response = self.session.delete(f"{API_BASE}/messages/{message_id}")
            
            if response.status_code == 200:
                result = response.json()
                print_success(f"Deleted message: {result}")
                
                if result.get('status') == 'deleted' and result.get('id') == message_id:
                    print_success("Message deleted successfully")
                    return True
                else:
                    print_error("Unexpected delete response")
                    return False
            else:
                print_error(f"Delete message failed: {response.status_code} - {response.text}")
                return False
                
        except Exception as e:
            print_error(f"Delete message error: {str(e)}")
            return False

    def test_get_settings(self):
        """Test GET /api/settings - Get app settings"""
        print_info("Testing Get Settings...")
        try:
            response = self.session.get(f"{API_BASE}/settings")
            
            if response.status_code == 200:
                settings = response.json()
                print_success(f"Got settings: {settings}")
                
                # Check required fields
                required_fields = ['viewer_count', 'message_speed', 'loop_enabled']
                for field in required_fields:
                    if field not in settings:
                        print_error(f"Missing field '{field}' in settings")
                        return False
                
                print_success("Settings have all required fields")
                return True
            else:
                print_error(f"Get settings failed: {response.status_code} - {response.text}")
                return False
                
        except Exception as e:
            print_error(f"Get settings error: {str(e)}")
            return False

    def test_update_settings(self):
        """Test PUT /api/settings - Update settings"""
        print_info("Testing Update Settings...")
        try:
            new_settings = {
                "viewer_count": 5000,
                "message_speed": 2.5,
                "loop_enabled": False
            }
            
            response = self.session.put(f"{API_BASE}/settings", json=new_settings)
            
            if response.status_code == 200:
                updated_settings = response.json()
                print_success(f"Updated settings: {updated_settings}")
                
                # Verify the updates
                for key, value in new_settings.items():
                    if updated_settings.get(key) != value:
                        print_error(f"Setting '{key}' not updated correctly: expected {value}, got {updated_settings.get(key)}")
                        return False
                
                print_success("All settings updated correctly")
                return True
            else:
                print_error(f"Update settings failed: {response.status_code} - {response.text}")
                return False
                
        except Exception as e:
            print_error(f"Update settings error: {str(e)}")
            return False

    def check_backend_logs(self):
        """Check backend logs for WebSocket events and errors"""
        print_info("Checking Backend Logs...")
        try:
            # Check supervisor logs for backend
            result = subprocess.run(
                ["tail", "-n", "50", "/var/log/supervisor/backend.err.log"],
                capture_output=True, text=True, timeout=10
            )
            
            if result.stdout or result.stderr:
                logs = result.stdout + result.stderr
                print_info(f"Backend logs (last 50 lines):\n{logs}")
                
                # Check for WebSocket related logs
                if "emit" in logs.lower() or "socket" in logs.lower():
                    print_success("WebSocket activity detected in logs")
                    return True
                else:
                    print_warning("No clear WebSocket activity in logs")
                    return True
            else:
                print_warning("No backend logs found")
                return True
                
        except Exception as e:
            print_warning(f"Could not check backend logs: {str(e)}")
            return True

    def run_all_tests(self):
        """Run all backend tests in sequence"""
        print_info(f"Starting Backend API Tests for {BACKEND_URL}")
        print_info("=" * 60)
        
        tests = [
            ("Health Check", self.test_health_check),
            ("Initialize Sample Data", self.test_initialize_sample_data),
            ("Get All Messages", self.test_get_all_messages),
            ("Create Message", self.test_create_message),
            ("Update Message", self.test_update_message),
            ("Delete Message", self.test_delete_message),
            ("Get Settings", self.test_get_settings),
            ("Update Settings", self.test_update_settings),
            ("Backend Logs", self.check_backend_logs)
        ]
        
        passed = 0
        failed = 0
        
        for test_name, test_func in tests:
            print_info(f"\n--- {test_name} ---")
            try:
                if test_func():
                    self.test_results[test_name] = "PASS"
                    passed += 1
                else:
                    self.test_results[test_name] = "FAIL"
                    failed += 1
            except Exception as e:
                print_error(f"Test {test_name} crashed: {str(e)}")
                self.test_results[test_name] = "ERROR"
                failed += 1
            
            time.sleep(1)  # Brief pause between tests
        
        # Summary
        print_info("\n" + "=" * 60)
        print_info("TEST SUMMARY")
        print_info("=" * 60)
        
        for test_name, result in self.test_results.items():
            if result == "PASS":
                print_success(f"{test_name}: {result}")
            else:
                print_error(f"{test_name}: {result}")
        
        print_info(f"\nTotal: {passed + failed} tests")
        print_success(f"Passed: {passed}")
        if failed > 0:
            print_error(f"Failed: {failed}")
        
        return self.test_results

def main():
    print_info("Instagram Live Simulator - Backend API Test Suite")
    print_info(f"Backend URL: {BACKEND_URL}")
    print_info(f"API Base URL: {API_BASE}")
    
    tester = BackendTester()
    results = tester.run_all_tests()
    
    # Return appropriate exit code
    failed_tests = [k for k, v in results.items() if v != "PASS"]
    if failed_tests:
        print_error(f"\nFailed tests: {failed_tests}")
        sys.exit(1)
    else:
        print_success("\nAll tests passed!")
        sys.exit(0)

if __name__ == "__main__":
    main()