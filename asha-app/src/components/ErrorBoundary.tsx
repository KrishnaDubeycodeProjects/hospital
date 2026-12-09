import React, { Component, ErrorInfo, ReactNode } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, SafeAreaView, ScrollView } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AlertTriangle } from 'lucide-react-native';
import { color, radius, space } from '../ui/theme';
import { cachedLanguage, pick } from '../utils/storedLanguage';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
    };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Captured by ErrorBoundary:', error, errorInfo);
    this.setState({ errorInfo });
  }

  handleRestart = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  handleResetCacheAndRestart = async () => {
    try {
      await AsyncStorage.clear();
    } catch (e) {
      console.warn('AsyncStorage clear failed:', e);
    }
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  render() {
    if (this.state.hasError) {
      const lang = cachedLanguage();
      const tr = (en: string, mr: string) => pick(lang, en, mr);
      return (
        <SafeAreaView style={styles.container}>
          <ScrollView contentContainerStyle={styles.content}>
            <View style={styles.card}>
              <View style={styles.iconCircle}>
                <AlertTriangle size={30} color={color.amber} strokeWidth={2} />
              </View>
              <Text style={styles.title}>{tr('AarogyaFlow', 'आरोग्यफ्लो')}</Text>
              <Text style={styles.subtitle}>
                {tr('Something went wrong. You can restart safely.', 'काहीतरी चूक झाली. तुम्ही अ‍ॅप पुन्हा सुरू करू शकता.')}
              </Text>

              <View style={styles.errorBox}>
                <Text style={styles.errorText}>
                  {this.state.error?.message || tr('Please restart the app to continue.', 'पुढे जाण्यासाठी अ‍ॅप पुन्हा सुरू करा.')}
                </Text>
              </View>

              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={this.handleRestart}
                activeOpacity={0.85}
              >
                <Text style={styles.primaryBtnText}>{tr('Restart App', 'अ‍ॅप पुन्हा सुरू करा')}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={this.handleResetCacheAndRestart}
                activeOpacity={0.85}
              >
                <Text style={styles.secondaryBtnText}>{tr('Reset App Data', 'अ‍ॅप डेटा रीसेट करा')}</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </SafeAreaView>
      );
    }

    return this.props.children;
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: color.canvas,
  },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: space.xl,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: color.surface,
    borderRadius: radius.card,
    padding: space.xl,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: color.line,
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: color.amberSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.lg,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: color.ink,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 14,
    color: color.muted,
    marginTop: space.xs,
    marginBottom: space.lg,
    textAlign: 'center',
    lineHeight: 20,
  },
  errorBox: {
    width: '100%',
    backgroundColor: color.redSoft,
    borderWidth: 1,
    borderColor: color.redLine,
    borderRadius: radius.control,
    padding: space.md,
    marginBottom: space.lg,
  },
  errorText: {
    fontSize: 13,
    color: color.redText,
    lineHeight: 18,
  },
  primaryBtn: {
    width: '100%',
    minHeight: 48,
    backgroundColor: color.accent,
    paddingVertical: 12,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.sm,
  },
  primaryBtnText: {
    color: color.white,
    fontSize: 15,
    fontWeight: '700',
  },
  secondaryBtn: {
    width: '100%',
    minHeight: 48,
    backgroundColor: color.lineSoft,
    paddingVertical: 12,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    color: color.muted,
    fontSize: 14,
    fontWeight: '600',
  },
});
