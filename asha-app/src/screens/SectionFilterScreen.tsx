import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
} from 'react-native';
import { AppBar, Button, color, radius, space, touch, useTr } from '../ui';
import {
  Droplet,
  Wind,
  Smile,
  Activity,
  CheckCircle,
  Stethoscope,
} from 'lucide-react-native';

interface SectionFilterScreenProps {
  initialCategory?: 'Pregnancy' | 'Disease' | 'Child';
  onBack: () => void;
  onApply: (selectedSubFilter: string) => void;
}

export const SectionFilterScreen: React.FC<SectionFilterScreenProps> = ({
  initialCategory = 'Pregnancy',
  onBack,
  onApply,
}) => {
  const tr = useTr();
  const [category] = useState<'Pregnancy' | 'Disease'>(
    initialCategory === 'Disease' ? 'Disease' : 'Pregnancy'
  );

  const [selectedPregnancyOption, setSelectedPregnancyOption] =
    useState('All Pregnancy');
  const [selectedDiseaseOption, setSelectedDiseaseOption] =
    useState('All Diseases');

  const pregnancyOptions = [
    { key: 'All Pregnancy', label: tr('All Pregnancy', 'सर्व गरोदर माता') },
    { key: 'First Trimester', label: tr('First Trimester', 'पहिली तिमाही') },
    { key: 'Second Trimester', label: tr('Second Trimester', 'दुसरी तिमाही') },
    { key: 'Third Trimester', label: tr('Third Trimester', 'तिसरी तिमाही') },
    { key: 'High Risk Pregnancy', label: tr('High Risk Pregnancy', 'उच्च जोखमीची गर्भधारणा') },
    { key: 'Antenatal Care (ANC)', label: tr('Antenatal Care (ANC)', 'प्रसूतीपूर्व काळजी (ANC)') },
    { key: 'Postnatal Care (PNC)', label: tr('Postnatal Care (PNC)', 'प्रसूतीपश्चात काळजी (PNC)') },
    { key: 'Immunization (TT)', label: tr('Immunization (Td/TT)', 'लसीकरण (Td/TT)') },
    { key: 'Nutrition & Supplements', label: tr('Nutrition & Supplements', 'पोषण व पूरक औषधे') },
    { key: 'Complications', label: tr('Complications', 'गुंतागुंत') },
  ];

  const diseaseOptions = [
    { title: 'All Diseases', label: tr('All Diseases', 'सर्व आजार'), icon: Stethoscope },
    { title: 'Hypertension', label: tr('Hypertension', 'उच्च रक्तदाब'), icon: Activity },
    { title: 'Diabetes', label: tr('Diabetes', 'मधुमेह'), icon: Droplet },
    { title: 'TB', label: tr('TB', 'क्षयरोग'), icon: Wind },
    { title: 'Asthma', label: tr('Asthma', 'दमा'), icon: Wind },
    { title: 'Mental Health', label: tr('Mental Health', 'मानसिक आरोग्य'), icon: Smile },
  ];

  const handleApply = () => {
    onApply(
      category === 'Pregnancy'
        ? selectedPregnancyOption
        : selectedDiseaseOption
    );
  };

  return (
    <View style={styles.container}>
      <AppBar
        title={category === 'Pregnancy' ? tr('Pregnancy', 'गरोदरपण') : tr('Select Disease Type', 'आजाराचा प्रकार निवडा')}
        onBack={onBack}
        backLabel={tr('Back', 'मागे')}
      />

      <ScrollView contentContainerStyle={styles.content}>
        {category === 'Pregnancy' ? (
          <View style={styles.listCard}>
            {pregnancyOptions.map((opt) => {
              const isSelected = selectedPregnancyOption === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  style={styles.radioRow}
                  onPress={() => setSelectedPregnancyOption(opt.key)}
                  activeOpacity={0.7}
                >
                  <View
                    style={[
                      styles.radioCircle,
                      isSelected && styles.radioCircleSelected,
                    ]}
                  >
                    {isSelected && <View style={styles.radioDot} />}
                  </View>
                  <Text
                    style={[
                      styles.radioLabel,
                      isSelected && styles.radioLabelSelected,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : (
          <View style={styles.listCard}>
            {diseaseOptions.map((item) => {
              const IconComp = item.icon;
              const isSelected = selectedDiseaseOption === item.title;
              return (
                <TouchableOpacity
                  key={item.title}
                  style={styles.diseaseRow}
                  onPress={() => setSelectedDiseaseOption(item.title)}
                  activeOpacity={0.7}
                >
                  <View style={styles.diseaseIconWrap}>
                    <IconComp size={20} color={color.accent} />
                  </View>
                  <Text style={styles.diseaseLabel}>{item.label}</Text>
                  {isSelected && (
                    <CheckCircle size={20} color={color.accent} />
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </ScrollView>

      <View style={styles.footer}>
        <Button
          label={category === 'Pregnancy' ? tr('Apply', 'लागू करा') : tr('Show Grid', 'तक्ता पहा')}
          onPress={handleApply}
        />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: color.canvas,
  },
  content: {
    padding: space.lg,
    paddingBottom: 110,
  },
  listCard: {
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.line,
    overflow: 'hidden',
  },
  radioRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: touch,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  radioCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: color.faint,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  radioCircleSelected: {
    borderColor: color.accent,
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: color.accent,
  },
  radioLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    lineHeight: 20,
    color: color.ink,
  },
  radioLabelSelected: {
    fontWeight: '700',
    color: color.accentPressed,
  },
  diseaseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: touch,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  diseaseIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: color.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  diseaseLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '600',
    color: color.ink,
  },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: color.surface,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderTopWidth: 1,
    borderTopColor: color.line,
  },
});
